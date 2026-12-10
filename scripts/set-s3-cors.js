#!/usr/bin/env node
/**
 * Apply S3 CORS for direct browser PUTs via /images/presignUpload.
 * Prefer POST /images/upload (Vercel Blob) for production web — no S3 CORS needed.
 *
 * Usage (requires AWS credentials with s3:PutBucketCORS):
 *   node scripts/set-s3-cors.js
 */
require('dotenv').config()

const { S3Client, PutBucketCorsCommand, GetBucketCorsCommand } = require('@aws-sdk/client-s3')

async function main() {
    const bucket = process.env.S3_BUCKET
    const region = process.env.AWS_REGION
    if (!bucket || !region || !process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) {
        throw new Error('Need S3_BUCKET, AWS_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY')
    }

    const client = new S3Client({
        region,
        credentials: {
            accessKeyId: process.env.AWS_ACCESS_KEY_ID,
            secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
        },
    })

    const CORSConfiguration = {
        CORSRules: [
            {
                AllowedOrigins: [
                    'http://localhost:3000',
                    'https://padpal-web.vercel.app',
                ],
                AllowedMethods: ['GET', 'PUT', 'POST', 'HEAD'],
                AllowedHeaders: ['*'],
                ExposeHeaders: ['ETag', 'x-amz-request-id'],
                MaxAgeSeconds: 3000,
            },
        ],
    }

    await client.send(new PutBucketCorsCommand({ Bucket: bucket, CORSConfiguration }))
    const current = await client.send(new GetBucketCorsCommand({ Bucket: bucket }))
    console.log(JSON.stringify(current.CORSRules, null, 2))
}

main().catch((err) => {
    console.error(err.message || err)
    process.exit(1)
})
