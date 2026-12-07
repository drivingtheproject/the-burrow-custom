-- The house admin (simple setup): one setup account every Burrow has, signed
-- in as `admin` on the first run. It is a Keeper for every permission, and it
-- is not one of the family: no roster, menu of people, wall, task list,
-- calendar or birthday names it. At most one row carries the mark.
ALTER TABLE users ADD COLUMN house_admin INTEGER NOT NULL DEFAULT 0 CHECK (house_admin IN (0, 1));
CREATE UNIQUE INDEX IF NOT EXISTS users_one_house_admin ON users(house_admin) WHERE house_admin = 1;
