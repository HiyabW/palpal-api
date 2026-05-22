require('dotenv').config()

const mongoose = require('mongoose')
const Image = require('../models/imageModels')
const {
    buildObjectKey,
    uploadBuffer,
} = require('../helpers/storage')

const BASE64_DATA_URL_PATTERN = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/

async function migrateBase64Images() {
    await mongoose.connect(process.env.MONGODB_URI)

    const images = await Image.find({ image: /^data:image\// })
    let migrated = 0
    let skipped = 0
    let failed = 0

    for (const imageDoc of images) {
        const match = imageDoc.image.match(BASE64_DATA_URL_PATTERN)

        if (!match) {
            skipped += 1
            continue
        }

        const [, contentType, base64Data] = match

        try {
            const buffer = Buffer.from(base64Data, 'base64')
            const key = buildObjectKey(imageDoc.owner.toString(), contentType)
            const imageUrl = await uploadBuffer({ key, buffer, contentType })

            imageDoc.image = imageUrl
            await imageDoc.save()
            migrated += 1
            console.log(`Migrated ${imageDoc._id} -> ${imageUrl}`)
        } catch (error) {
            failed += 1
            console.error(`Failed to migrate ${imageDoc._id}:`, error.message)
        }
    }

    console.log(JSON.stringify({ migrated, skipped, failed, total: images.length }))
    await mongoose.connection.close()
}

migrateBase64Images()
    .then(() => process.exit(0))
    .catch((error) => {
        console.error(error)
        process.exit(1)
    })
