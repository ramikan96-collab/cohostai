// TEST PHASE: this Worker has no way to send email. "Send" only records the reply in the
// conversation (delivered = 0). test/safety.test.ts fails the build if a sender appears.
export const SENDING_ENABLED = false;
