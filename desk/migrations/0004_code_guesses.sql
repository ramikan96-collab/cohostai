-- Wrong phone-code guesses, counted across every address: a live code is thrown away after 20,
-- so many machines guessing together cannot work through the 8-digit space. Additive only.
ALTER TABLE login_codes ADD COLUMN wrong INTEGER NOT NULL DEFAULT 0;
