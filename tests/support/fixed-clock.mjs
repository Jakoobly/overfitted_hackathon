import { mock } from "node:test";

// Keep the ESF funding round and catalogue deadlines reproducible in the Next process.
mock.timers.enable({ apis: ["Date"], now: new Date(`${process.env.TEST_FIXTURE_DATE}T12:00:00Z`) });
