import { afterEach, describe, expect, test, vi } from 'vitest'

const { sendMock } = vi.hoisted(() => ({
  sendMock: vi.fn()
}))

vi.mock('@aws-sdk/client-s3', () => ({
  S3Client: class {
    send(command) {
      return sendMock(command)
    }
  },
  GetObjectCommand: class {
    constructor(input) {
      this.input = input
    }
  },
  PutObjectCommand: class {
    constructor(input) {
      this.input = input
    }
  }
}))

import { config } from '#/config.js'
import { mainLoop } from '#/services/migration.js'

const departureDate = '2024-03-10T08:00:00.000Z'
const operationDate = '2024-03-10T09:00:00.000Z'
const arrivalDate = '2024-03-10T15:00:00.000Z'

function document(creation, fishingActivities) {
  return {
    specifiedFishingTrip: { euTripId: 'TRIP-1' },
    specifiedVesselTransportMeans: {
      mmoId: 'vessel-1',
      registrationVesselCountry: 'GBR',
      ids: { cfr: 'GBR12345' },
      name: 'Test vessel'
    },
    creation: { $date: creation },
    fishingActivities
  }
}

function migrationData() {
  return [
    document(departureDate, [
      {
        type: 'DEPARTURE',
        occurrence: { $date: departureDate },
        relatedFLUXLocations: []
      }
    ]),
    document(operationDate, [
      {
        type: 'FISHING_OPERATION',
        specifiedFishingGears: [],
        specifiedCatches: []
      }
    ]),
    document('2024-03-10T11:00:00.000Z', [
      {
        type: 'FISHING_OPERATION',
        specifiedFishingGears: [],
        specifiedCatches: []
      }
    ]),
    document(arrivalDate, [
      {
        type: 'ARRIVAL',
        occurrence: { $date: '2024-03-10T16:00:00.000Z' },
        relatedFLUXLocations: [],
        specifiedCatches: [
          {
            species: { mmoId: 'COD', code: 'COD' },
            catchType: 'KEPT_IN_NET',
            specifiedSizeDistribution: 'LSC',
            weightInKg: '25'
          }
        ]
      }
    ])
  ]
}

describe('migration service', () => {
  afterEach(() => {
    config.set('aws.bucketName', null)
    sendMock.mockReset()
  })

  test('loads the port lookup once and saves successful versions with converted fields', async () => {
    config.set('aws.bucketName', 'test-bucket')
    const puts = []
    sendMock.mockImplementation(async (command) => {
      if (command.input.Key === 'input.json') {
        return {
          Body: {
            transformToString: async () => JSON.stringify(migrationData())
          }
        }
      }
      if (command.input.Key === 'p0data.json') {
        return {
          Body: {
            transformToString: async () =>
              JSON.stringify([{ id: 'PORT-1', name: 'Port' }])
          }
        }
      }
      puts.push(command.input)
      return {}
    })

    const result = await mainLoop('input.json')

    expect(result.successfulMigrations).toEqual(['TRIP-1_v1', 'TRIP-1_v2'])
    expect(result.status).toBe('completed')
    expect(
      sendMock.mock.calls.filter(
        ([command]) => command.input.Key === 'p0data.json'
      )
    ).toHaveLength(1)

    const firstRecord = JSON.parse(
      puts.find(({ Key }) => Key === 'TRIP-1_v1').Body
    )
    expect(firstRecord.version).toBe(1)
    expect(firstRecord.trip.startedAndFinishedToday).toBe(true)
    expect(firstRecord.trip.dateStarted).toBe(departureDate)
    expect(firstRecord.speciesNotLanded[0].weightAboveMinimumKg).toBe(25)
    expect(firstRecord.createdAt).toBe(departureDate)
    expect(firstRecord.updatedAt).toBe(arrivalDate)
    expect(firstRecord.completedAt).toBe('2024-03-10T16:00:00.000Z')

    const report = puts.find(({ Key }) => Key.includes('_MigrationReport_'))
    expect(report.Key).toMatch(/\.json$/)
  })

  test('returns a failure report when the source and report cannot be read or saved', async () => {
    sendMock.mockRejectedValue(new Error('S3 is unavailable'))

    const result = await mainLoop('missing.json')

    expect(result.status).toBe('failed')
    expect(result.reportSaved).toBe(false)
    expect(result.errors).toHaveLength(2)
    expect(result.errors[1].Error).toContain('Failed to save migration report')
  })
})
