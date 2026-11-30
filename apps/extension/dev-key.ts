// Dev builds only: a fixed public key so the unpacked extension always gets the same id, and the local Once page
// (apps/web/src/hybrid/site-bridge.ts DEV_EXTENSION_ID) can reach it without the person copying the id.
// This is a PUBLIC key, not a secret; the private half is not kept. check-secrets: allow
export const DEV_EXTENSION_KEY = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAnLiMH+Ft9oCvrioLZ6DqhLJ4FdVjAsqpjDZWyHsAbW6OhZWsLAygw0TBFsLBgsDhBLdVp2NhCPGX1BWkHjkc7xE0SCSFaPI6yc2h0XUtgO5Q0jx19fCC17vyrssvI/tc6H1WkjVrAK7gtB3Tghkzoud8UBoNzQGFAY8DB2W50IRwwosSAa+Aq8IqxVhbh0S+sE4Irm5CYqeztYaQT3lLZBXAqH7EDKRvXeXFlcry6mYOBDknjTY9wN1Wj8xAj/2/76mDCWdWlQ9Zc1bd/ww68yKMmbdLIxxhrX8ZNSZBFd5s/JlzpxYWVzC2Iq2oafLqCz3d4xFPEqF8l/a6Or3+pQIDAQAB'; // check-secrets: allow
export const DEV_EXTENSION_ID = 'lkpgfpjgdnmpkilgjebhdbkdmghladpg';
