const { sortImagesByOrder } = require('../helpers/imageOrder')

describe('sortImagesByOrder', () => {
    test('orders by `order`, unordered last, ties by id', () => {
        // Arrange
        const images = [
            { _id: 'c', order: 1 },
            { _id: 'z' },
            { _id: 'b', order: 0 },
            { _id: 'a', order: 1 },
            { _id: 'y', order: 'first' },
        ]

        // Act
        const sorted = sortImagesByOrder(images)

        // Assert
        expect(sorted.map((img) => img._id)).toEqual(['b', 'a', 'c', 'y', 'z'])
    })

    test('does not mutate the input and tolerates null', () => {
        const images = [{ _id: 'b', order: 1 }, { _id: 'a', order: 0 }]
        sortImagesByOrder(images)
        expect(images[0]._id).toBe('b')
        expect(sortImagesByOrder(null)).toEqual([])
    })
})
