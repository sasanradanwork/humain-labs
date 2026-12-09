"use strict";
/**
 * Data access. Every container except "applications" is partitioned on /id;
 * applications are partitioned on /studyId so a study's applicants sit together.
 */
// The ledger is partitioned by study, because every question asked of it — what has
// this study committed, what does it still owe — is a question about one study.
const PARTITION = { researchers: "id", participants: "id", groups: "id", studies: "id", applications: "studyId", ledger: "studyId", uptime: "id", votes: "id", standings: "id", photos: "id", accounts: "id" };
const QUERYABLE = new Set(["id", "userId", "researcherId", "studyId", "ownerId", "handle", "groupId", "publicId"]);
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
      try {
        const { resource } = await (await c(name)).item(id, pk ?? id).read();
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
    async remove(name, id, pk) {
      try { await (await c(name)).item(id, pk ?? id).delete(); } catch (e) { if (e.code !== 404) throw e; }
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
    async get(name, id) { return clone(data[name].get(id)); },
    async upsert(name, doc) { data[name].set(doc.id, clone(doc)); return doc; },
    async remove(name, id) { data[name].delete(id); },
  };
}

module.exports = { cosmosRepo, memoryRepo, PARTITION };
