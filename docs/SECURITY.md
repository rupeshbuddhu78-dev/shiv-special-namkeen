# Security notes

JWT access tokens, bcrypt password hashing, Helmet, CORS, rate limiting, Zod request validation and backend role checks are included. Login JWTs are intentionally persistent with no time-based expiry; the persisted `sessionVersion` revokes sessions on logout, password reset, suspension and deletion. Configure HTTPS, a strict CORS allowlist, MongoDB authentication/replica set, secret rotation, webhook signature verification, audit logging and transactional stock deduction before production deployment.
