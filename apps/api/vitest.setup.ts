// Isolate integration tests from the live local development database & Redis keyspace.
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  'postgresql://ess_pub:ess_pub_local_dev_only@127.0.0.1:5440/ess_publisher_test?schema=public';
process.env.REDIS_URL =
  process.env.TEST_REDIS_URL || 'redis://127.0.0.1:6380/1';
