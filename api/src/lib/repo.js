"use strict";
/**
 * Data access. Every container except "applications" is partitioned on /id;
 * applications are partitioned on /studyId so a study's applicants sit together.
 */
// The ledger is partitioned by study, because every question asked of it — what has
// this study committed, what does it still owe — is a question about one study.
const PARTITION = { researchers: "id", participants: "id", groups: "id", studies: "id", applications: "studyId", ledger: "studyId", uptime: "id", limits: "id", votes: "id", standings: "id", photos: "id", accounts: "id", claims: "studyId" };
const QUERYABLE = new Set(["id", "userId", "researcherId", "studyId", "ownerId", "handle", "groupId", "publicId"]);

/**
 * A point read needs the partition the document is in, and for most containers that is
 * the id itself. For the two partitioned by study it is not, and passing the id by
 * mistake reads an empty partition: Cosmos answers "no such document" rather than
 * failing, so the caller sees a missing record and says so to the user.
 *
 * That is a bug no test can catch, because the in-memory repository has no partitions
 * to get wrong. So both repositories refuse the call instead, and the mistake surfaces
 * the first time the line runs rather than the first time it runs in production.
 */
function partitionFor(name, id, pk) {
  const key = PARTITION[name];
  if (!key) throw new Error(`Unknown container ${name}`);
  if (key === "id") return pk ?? id;
  if (pk === undefined || pk === null || pk === "")
    throw new Error(`Reading ${name} by id needs its ${key} as the partition key — without it Cosmos reads the wrong partition and finds nothing.`);
  return pk;
}
const strip = (d) => { if (!d) return d; const { _rid, _self, _etag, _attachments, _ts, ...rest } = d; return rest; };

function cosmosRepo() {
  const { CosmosClient } = require("@azure/cosmos");
  const client = process.env.COSMOS_CONNECTION_STRING
    ? new CosmosClient(process.env.COSMOS_CONNECTION_STRING)
    : new CosmosClient({ endpoint: process.env.COSMOS_ENDPOINT, key: process.env.COSMOS_KEY });
  const dbName = process.env.COSMOS_DATABASE || "humain";

  /**
   * Make sure the container exists before using it, once per container per process.
   *
   * The template creates them, but a deployment whose template ran before a container was
   * added would otherwise fail on first use — and fail obscurely, because a read against a
   * container that isn't there comes back as "no such document" rather than "no such
   * container". That lands on whoever is registering, not on whoever could fix it, so the
   * API makes its own containers instead of assuming someone has.
   */
  const ready = new Map();
  function c(name) {
    if (!ready.has(name)) {
      const key = PARTITION[name];
      if (!key) throw new Error(`Unknown container ${name}`);
      ready.set(
        name,
        client.databases
          .createIfNotExists({ id: dbName })
          .then(({ database }) => database.containers.createIfNotExists({ id: name, partitionKey: { paths: ["/" + key] } }))
          .then(({ container }) => container)
          .catch((e) => {
            // Don't cache a failure: a transient error here would otherwise poison the
            // container for the life of the process.
            ready.delete(name);
            throw e;
          })
      );
    }
    return ready.get(name);
  }

  return {
    async all(name) {
      const { resources } = await (await c(name)).items.query("SELECT * FROM c").fetchAll();
      return resources.map(strip);
    },
    async where(name, field, value) {
      if (!QUERYABLE.has(field)) throw new Error(`Field ${field} is not queryable`);
      const { resources } = await (await c(name)).items
        .query({ query: `SELECT * FROM c WHERE c.${field} = @v`, parameters: [{ name: "@v", value }] })
        .fetchAll();
      return resources.map(strip);
    },
    async get(name, id, pk) {
      const part = partitionFor(name, id, pk);
      try {
        const { resource } = await (await c(name)).item(id, part).read();
        return resource ? strip(resource) : null;
      } catch (e) {
        if (e.code === 404) return null;
        throw e;
      }
    },
    async upsert(name, doc) {
      await (await c(name)).items.upsert(doc);
      return doc;
    },
    /**
     * Write a document only if its id is not already taken. True if this call wrote it.
     *
     * The one atomic operation available here, and the only way to settle a race over
     * something there is a fixed number of. Read-then-write cannot: two requests both
     * read "one place left", both decide they may have it, and both write. Cosmos
     * refuses a create when the id exists in that partition, so exactly one of the two
     * callers is told it won.
     */
    async claim(name, doc) {
      try {
        await (await c(name)).items.create(doc);
        return true;
      } catch (e) {
        if (e.code === 409) return false;
        throw e;
      }
    },
    async remove(name, id, pk) {
      const part = partitionFor(name, id, pk);
      try { await (await c(name)).item(id, part).delete(); } catch (e) { if (e.code !== 404) throw e; }
    },
  };
}

/** In-memory repository, used by the tests. */
function memoryRepo(seed = {}) {
  const data = {};
  for (const k of Object.keys(PARTITION)) data[k] = new Map((seed[k] || []).map((d) => [d.id, JSON.parse(JSON.stringify(d))]));
  const clone = (d) => (d ? JSON.parse(JSON.stringify(d)) : null);
  return {
    data,
    async all(name) { return [...data[name].values()].map(clone); },
    async where(name, field, value) { return [...data[name].values()].filter((d) => d[field] === value).map(clone); },
    async get(name, id, pk) { partitionFor(name, id, pk); return clone(data[name].get(id)); },
    async upsert(name, doc) { data[name].set(doc.id, clone(doc)); return doc; },
    // Same contract as the Cosmos one: only the first caller for an id writes.
    async claim(name, doc) {
      if (data[name].has(doc.id)) return false;
      data[name].set(doc.id, clone(doc));
      return true;
    },
    async remove(name, id, pk) { partitionFor(name, id, pk); data[name].delete(id); },
  };
}

module.exports = { cosmosRepo, memoryRepo, PARTITION, partitionFor };
