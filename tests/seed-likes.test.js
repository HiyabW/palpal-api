/**
 * @fileoverview Unit tests for seeding seed-user likes on the owner account.
 */
const mongoose = require('mongoose')
const Match = require('../models/matchModels')
const { seedIncomingLikesToHeyab } = require('../scripts/seed-data')

describe('seedIncomingLikesToHeyab', () => {
  const owner = { _id: new mongoose.Types.ObjectId() }
  const seeded = Array.from({ length: 10 }, (_, i) => ({
    _id: new mongoose.Types.ObjectId(),
    email: `seed${i}@example.com`,
  }))

  let bulkWrite
  let deleteMany

  beforeEach(() => {
    bulkWrite = jest.spyOn(Match, 'bulkWrite').mockResolvedValue({})
    deleteMany = jest.spyOn(Match, 'deleteMany').mockResolvedValue({ deletedCount: 0 })
  })

  afterEach(() => jest.restoreAllMocks())

  test('upserts a right swipe from 80% of seed users to the owner', async () => {
    const count = await seedIncomingLikesToHeyab(owner, seeded)

    expect(count).toBe(8)
    const ops = bulkWrite.mock.calls[0][0]
    expect(ops).toHaveLength(8)
    for (const { updateOne } of ops) {
      expect(updateOne.upsert).toBe(true)
      expect(updateOne.filter.to).toBe(owner._id)
      expect(updateOne.update.$set).toMatchObject({ to: owner._id, type: 'user', isAMatch: true })
    }
  })

  test('matches existing swipes that have no type so reruns do not hit the unique index', async () => {
    await seedIncomingLikesToHeyab(owner, seeded)

    const { filter } = bulkWrite.mock.calls[0][0][0].updateOne
    expect(filter.type).toEqual({ $ne: 'listing' })
    expect(deleteMany.mock.calls[0][0].type).toEqual({ $ne: 'listing' })
  })

  test('removes swipes on the owner from the other 20%', async () => {
    await seedIncomingLikesToHeyab(owner, seeded)

    const likerIds = bulkWrite.mock.calls[0][0].map(({ updateOne }) => String(updateOne.filter.from))
    const removedIds = deleteMany.mock.calls[0][0].from.$in.map(String)
    expect(removedIds).toHaveLength(2)
    expect(removedIds.some((id) => likerIds.includes(id))).toBe(false)
  })
})
