// Which file each picture in the catalogue actually is.
//
// Kept apart from lib/covers.js because that file is mirrored on the server, which has no
// bundler and no business knowing about image files. The server validates the id; this
// turns the id into something to draw.
import networkCables from "./network-cables.webp";
import robotHumanHands from "./robot-human-hands.webp";

const FILES = {
  "network-cables": networkCables,
  "robot-human-hands": robotHumanHands,
};

/** The image for a cover id, or null for one we don't have — a card then draws its pattern. */
export const coverSrc = (id) => FILES[String(id || "")] || null;
