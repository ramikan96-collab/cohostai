-- Wrong phone-code guesses, counted across every address: a live code is thrown away after 500
-- (see MAX_CODE_GUESSES), so many machines guessing together cannot work through the code space.
-- Additive only. (Already applied on live: comment-only change.)
ALTER TABLE login_codes ADD COLUMN wrong INTEGER NOT NULL DEFAULT 0;
