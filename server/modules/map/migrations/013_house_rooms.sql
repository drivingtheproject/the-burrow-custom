-- The house's own words for the Map (Setup, M7a).
--
-- map_room_names: a Keeper's name for one room of the drawn plan, in place of
-- the plan's own ("Kids Room 1" → "Aarav's Room"). No row: the plan's name.
-- map_area_rooms: which Map room one Home Assistant area is, so its devices
-- can be placed without dragging each one. room_id NULL: "not on the Map".
-- The area's name is kept as Home Assistant gave it when saved, so the desk
-- and the export can name an area Home Assistant no longer answers for.
CREATE TABLE IF NOT EXISTS map_room_names (
  room_id    TEXT PRIMARY KEY,
  label      TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 24),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS map_area_rooms (
  area_id    TEXT PRIMARY KEY CHECK (length(area_id) BETWEEN 1 AND 80),
  area_name  TEXT NOT NULL CHECK (length(area_name) BETWEEN 1 AND 80),
  room_id    TEXT,
  updated_at TEXT NOT NULL
);
