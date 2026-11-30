// Runs before each test file (jest setupFiles). CI provides DATABASE_URL.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgresql://postgres:postgres@localhost:5432/mod_resto_test';
process.env.JWT_ACCESS_SECRET ??= 'test-secret-test-secret-test-secret-test-secret';
process.env.API_RATE_LIMIT = '100000';
process.env.LOGIN_RATE_LIMIT = '100000';
process.env.SUPER_ADMIN_EMAIL = 'admin@platform.test';
process.env.SUPER_ADMIN_PASSWORD = 'super-admin-password-123';
process.env.QR_ORDER_RATE_LIMIT = '100000';
