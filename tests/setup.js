process.env.NODE_ENV = 'test'
process.env.ACCESS_TOKEN_SECRET =
    process.env.ACCESS_TOKEN_SECRET || 'test-access-secret-padpal-api-32chars'
process.env.REFRESH_TOKEN_SECRET =
    process.env.REFRESH_TOKEN_SECRET || 'test-refresh-secret-padpal-api-32chars'
process.env.S3_BUCKET = process.env.S3_BUCKET || 'padpal-test-bucket'
process.env.AWS_REGION = process.env.AWS_REGION || 'us-east-2'
process.env.AWS_ACCESS_KEY_ID = process.env.AWS_ACCESS_KEY_ID || 'test'
process.env.AWS_SECRET_ACCESS_KEY = process.env.AWS_SECRET_ACCESS_KEY || 'test'
