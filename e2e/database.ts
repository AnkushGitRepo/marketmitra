// The database the tests may write to. It is dropped before every run, so only a local server is accepted.

export const E2E_DB = 'marketmitra_e2e';
export const E2E_MONGODB_URI = process.env.E2E_MONGODB_URI ?? 'mongodb://127.0.0.1:27017';

if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(E2E_MONGODB_URI)) {
  throw new Error('E2E_MONGODB_URI must point at a local MongoDB, such as mongodb://127.0.0.1:27017');
}
