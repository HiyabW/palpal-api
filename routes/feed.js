const express = require('express');
const router = express.Router();
const User = require('../models/userModels')
const Image = require('../models/imageModels');
const asyncHandler = require('../helpers/asyncHandler')
const { buildFeedPipeline, formatFeedResponse } = require('../helpers/feedScoring')

router.post('/getUser', asyncHandler(async (req, res, next) => {
    const user = await User.findOne({ _id: req.user._id })
    let images = {}
    const currUserImages = await Image.find({ owner: user._id })
    images = [...currUserImages]

    res.setHeader("Access-Control-Allow-Origin", '*')
    res.setHeader("Access-Control-Allow-Methods", 'GET, POST')
    res.setHeader("Access-Control-Allow-Headers", 'Content-Type,Authorization,timeout')
    res.send({ user, images })
}))

router.post('/', asyncHandler(async (req, res, next) => {
    const currUser = await User.findOne({ _id: req.user._id })
    const today = new Date()
    const pipeline = buildFeedPipeline(currUser, today)
    const candidates = await User.aggregate(pipeline)
    const { compatibleUsers, scoring, images } = formatFeedResponse(candidates)

    res.setHeader("Access-Control-Allow-Origin", '*')
    res.setHeader("Access-Control-Allow-Methods", 'GET, POST')
    res.setHeader("Access-Control-Allow-Headers", 'Content-Type,Authorization,timeout')
    res.send({ compatibleUsers, scoring, images })
}))

module.exports = router;
