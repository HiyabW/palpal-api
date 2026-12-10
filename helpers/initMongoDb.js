const mongoose = require('mongoose')
const logger = require('./logger')

mongoose.connect(process.env.MONGODB_URI)
    .catch((err) => {
        logger.error({ err }, 'mongodb connection failed')
    })

mongoose.connection.on('connected', () => {
    logger.info('mongodb connected')
})

mongoose.connection.on('error', (err) => {
    logger.error({ err }, 'mongodb connection error')
})

mongoose.connection.on('disconnected', () => {
    logger.warn('mongodb disconnected')
})
