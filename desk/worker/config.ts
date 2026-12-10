// TEST PHASE: this Worker has no way to send email. "Send" only records the reply in the
// conversation (delivered = 0). test/safety.test.ts fails the build if a sender appears.
export const SENDING_ENABLED = false;

// Workers AI's free allowance is 10,000 neurons a day (the account is on the Workers Free plan,
// so past it calls fail, nothing is charged). A Qwen draft costs about 150 to 250 neurons per
// model call and up to 3 calls (unreadable answer, self-check rewrite), so 35 a day fits.
export const DAILY_DRAFT_LIMIT = 35;
