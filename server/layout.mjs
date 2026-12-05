import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export const MAIN_FLOOR_ID = "main";

export class LayoutError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function newLayout() {
  return {
    version: 1,
    revision: 0,
    floors: [{ id: MAIN_FLOOR_ID, name: "Main floor" }],
    rooms: {},
  };
}

function validateLayout(layout) {
  if (layout?.version !== 1 || !Number.isSafeInteger(layout.revision) ||
    !Array.isArray(layout.floors) || !layout.floors.some((floor) => floor.id === MAIN_FLOOR_ID) ||
    !layout.rooms || typeof layout.rooms !== "object" || Array.isArray(layout.rooms)) {
    throw new LayoutError("The saved office layout could not be read.", 500);
  }
  return layout;
}

function nameFrom(value) {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name || name.length > 60 || /\p{Cc}/u.test(name)) {
    throw new LayoutError("Enter a name between 1 and 60 characters.");
  }
  return name;
}

function floorName(layout, proposed, exceptId) {
  const name = nameFrom(proposed);
  if (layout.floors.some((floor) => floor.id !== exceptId && floor.name.toLowerCase() === name.toLowerCase())) {
    throw new LayoutError("A floor already has that name.");
  }
  return name;
}

function floorWithId(layout, id) {
  const floor = layout.floors.find((item) => item.id === id);
  if (!floor) throw new LayoutError("That floor no longer exists.", 404);
  return floor;
}

function editLayout(layout, action, projects) {
  if (!action || typeof action !== "object") throw new LayoutError("Choose an office change.");

  switch (action.type) {
    case "add-floor":
      layout.floors.push({ id: randomUUID(), name: floorName(layout, action.name) });
      break;
    case "rename-floor": {
      const floor = floorWithId(layout, action.floorId);
      floor.name = floorName(layout, action.name, floor.id);
      break;
    }
    case "reorder-floor": {
      const floor = floorWithId(layout, action.floorId);
      if (!["up", "down"].includes(action.direction)) throw new LayoutError("Choose a floor direction.");
      const index = layout.floors.indexOf(floor);
      const destination = index + (action.direction === "up" ? -1 : 1);
      if (destination >= 0 && destination < layout.floors.length) {
        layout.floors.splice(index, 1);
        layout.floors.splice(destination, 0, floor);
      }
      break;
    }
    case "remove-floor": {
      const floor = floorWithId(layout, action.floorId);
      if (floor.id === MAIN_FLOOR_ID) throw new LayoutError("The main floor is the home for new rooms.");
      if (Object.values(layout.rooms).some((room) => room.floorId === floor.id)) {
        throw new LayoutError("Move the rooms on this floor before removing it.");
      }
      layout.floors = layout.floors.filter((item) => item !== floor);
      break;
    }
    case "move-room":
    case "rename-room": {
      const project = projects.find((item) => item.id === action.projectId);
      if (!project) throw new LayoutError("That project room is no longer available.", 404);
      const room = layout.rooms[project.id] ?? { floorId: MAIN_FLOOR_ID };
      if (action.type === "move-room") room.floorId = floorWithId(layout, action.floorId).id;
      else room.name = nameFrom(action.name);
      layout.rooms[project.id] = room;
      break;
    }
    default:
      throw new LayoutError("Unknown office change.");
  }
}

export function createLayoutStore(path) {
  let pending = Promise.resolve();

  async function read() {
    try {
      return validateLayout(JSON.parse(await readFile(path, "utf8")));
    } catch (error) {
      if (error.code === "ENOENT") return newLayout();
      if (error instanceof SyntaxError) throw new LayoutError("The saved office layout could not be read.", 500);
      throw error;
    }
  }

  async function save(layout) {
    await mkdir(dirname(path), { recursive: true });
    const temporary = path + "." + randomUUID() + ".tmp";
    try {
      await writeFile(temporary, JSON.stringify(layout, null, 2) + "\n", { flag: "wx", mode: 0o600 });
      await rename(temporary, path);
    } catch (error) {
      await unlink(temporary).catch(() => {});
      throw error;
    }
  }

  function change(revision, action, projects) {
    const result = pending.then(async () => {
      const layout = await read();
      if (revision !== layout.revision) {
        throw new LayoutError("The office changed in another window. Try the edit again.", 409);
      }
      editLayout(layout, action, projects);
      layout.revision++;
      await save(layout);
      return layout;
    });
    pending = result.catch(() => {});
    return result;
  }

  return { read, change };
}
