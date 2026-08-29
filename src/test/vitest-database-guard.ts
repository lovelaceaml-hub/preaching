import { assertNonProductionTestDatabase } from "@/lib/partner/test-database-guard";

// Vitest loads this before collecting any test file. This makes the database
// boundary structural instead of depending on each integration suite to
// remember a local beforeEach or beforeAll hook.
assertNonProductionTestDatabase();
