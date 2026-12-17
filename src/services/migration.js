import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand
} from '@aws-sdk/client-s3'
import { config } from '#/config.js'

const s3Client = new S3Client({
  region: 'eu-west-2'
})

function getBucketName() {
  const bucketName = config.get('aws.bucketName')
  if (!bucketName) {
    throw new Error('AWS_BUCKET_NAME is not configured')
  }
  return bucketName
}

export async function upload(objectKey, input) {
  await s3Client.send(
    new PutObjectCommand({
      Bucket: getBucketName(),
      Key: objectKey,
      Body: JSON.stringify(input),
      ContentType: 'application/json'
    })
  )

  console.log(`Uploaded ${objectKey}`)
}

async function getJsonBlob(objectKey) {
  const response = await s3Client.send(
    new GetObjectCommand({
      Bucket: getBucketName(),
      Key: objectKey
    })
  )

  const text = await response.Body.transformToString()
  return JSON.parse(text)
}

// functionality of migration

function toDate(value) {
  const date = new Date(value?.$date ?? value)
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid date: ${JSON.stringify(value)}`)
  }
  return date
}

function formatMongoDate(mongoDate) {
  const d = toDate(mongoDate)

  return (
    [
      String(d.getUTCDate()).padStart(2, '0'),
      String(d.getUTCMonth() + 1).padStart(2, '0'),
      String(d.getUTCFullYear()).slice(-2)
    ].join('') +
    '-' +
    [
      String(d.getUTCHours()).padStart(2, '0'),
      String(d.getUTCMinutes()).padStart(2, '0'),
      String(d.getUTCSeconds()).padStart(2, '0')
    ].join('')
  )
}

function mapSpeciesCaught(catch_) {
  const id = catch_.species.mmoId
  const weight = Number(catch_.weightInKg ?? 0)

  return {
    id,
    faoCodeSnapshot: catch_.species.code,
    nameSnapshot: '', // to be done later: speciesNameLookup[id?.toUpperCase()] ?? null,

    weightAboveMinimumKg:
      catch_.catchType !== 'DISCARDED' &&
      catch_.specifiedSizeDistribution === 'LSC'
        ? weight
        : 0,

    weightBelowMinimumKg:
      catch_.catchType !== 'DISCARDED' &&
      catch_.specifiedSizeDistribution === 'BMS'
        ? weight
        : 0,

    weightLegallyDiscardedKg: catch_.catchType === 'DISCARDED' ? weight : 0,

    weightPrecision: 'oneDecimalPoint'
  }
}

function sameCalendarDate(first, second) {
  const firstDate = toDate(first)
  const secondDate = toDate(second)

  return (
    firstDate.getUTCFullYear() === secondDate.getUTCFullYear() &&
    firstDate.getUTCMonth() === secondDate.getUTCMonth() &&
    firstDate.getUTCDate() === secondDate.getUTCDate()
  )
}

async function createCatchRecord(version, DEP, FO, ARR, portLookup) {
  const speciesCaught = ARR.fishingActivities
    .flatMap((activity) => activity.specifiedCatches ?? [])
    .filter((catch_) => catch_.catchType === 'KEPT_IN_NET')
    .map(mapSpeciesCaught)

  const gears = FO.fishingActivities
    .filter((activity) => activity.type === 'FISHING_OPERATION')
    .map((activity) => ({
      id: activity.specifiedFishingGears?.[0]?.mmoId?.split('|')[0],
      codeSnapshot: activity.specifiedFishingGears?.[0]?.type,
      speciesCaught: (activity.specifiedCatches ?? [])
        .filter((catch_) => ['ONBOARD', 'DISCARDED'].includes(catch_.catchType))
        .map(mapSpeciesCaught)
    }))

  const startedAndFinishedToday = sameCalendarDate(
    DEP?.fishingActivities?.[0]?.occurrence,
    ARR?.fishingActivities?.[0]?.occurrence
  )

  const depLocationId =
    DEP?.fishingActivities?.[0]?.relatedFLUXLocations?.find(
      (location) => location.scheme === 'LOCATION'
    )?.mmoId ?? null

  const depLocationCode =
    DEP?.fishingActivities?.[0]?.relatedFLUXLocations?.find(
      (location) => location.scheme === 'LOCATION'
    )?._id ?? null

  const arrLocationId =
    ARR?.fishingActivities?.[0]?.relatedFLUXLocations?.find(
      (location) => location.scheme === 'LOCATION'
    )?.mmoId ?? null

  const arrLocationCode =
    ARR?.fishingActivities?.[0]?.relatedFLUXLocations?.find(
      (location) => location.scheme === 'LOCATION'
    )?._id ?? null

  const VSR = ARR ?? FO ?? DEP

  const createdAt = toDate(DEP.creation)
  const submittedAt = toDate(ARR.creation ?? FO.creation ?? DEP.creation)

  return {
    _id: `${DEP.specifiedFishingTrip.euTripId}_v${version}`,
    schemaVersion: 1,
    catchRecordReference: `${VSR.specifiedVesselTransportMeans.registrationVesselCountry}-${VSR.specifiedVesselTransportMeans.ids.cfr}-${formatMongoDate(createdAt)}`,
    ownerUserId: DEP.specifiedVesselTransportMeans.mmoId,
    status: 'SUBMITTED',
    version,
    numberOfSubmissions: version,
    hasUnsubmittedChanges: false,

    vessel: {
      id: VSR.specifiedVesselTransportMeans.mmoId,
      rssSnapshot: VSR.specifiedVesselTransportMeans.ids.cfr.replace(
        /^.{3}/,
        'RSS'
      ),
      nameSnapshot: VSR.specifiedVesselTransportMeans.name,
      externalMarkSnapshot: '',
      lengthOverallMetresSnapshot: ''
    },

    trip: {
      startedAndFinishedToday,
      dateStarted: toDate(DEP.fishingActivities[0].occurrence),
      dateEnded: toDate(ARR.fishingActivities[0].occurrence),

      departurePort: {
        id: depLocationId,
        codeSnapshot: depLocationCode,
        nameSnapshot: portLookup[depLocationId]
      },

      returnPort: {
        id: arrLocationId,
        codeSnapshot: arrLocationCode,
        nameSnapshot: portLookup[arrLocationId]
      }
    },

    pairFishing: {
      enabled: false,
      pairVessel: null,
      pairSkipperName: null
    },

    gears,

    speciesNotLanded: speciesCaught,

    artifacts: [],

    createdAt,
    createdBy: DEP.specifiedVesselTransportMeans.mmoId,
    updatedAt: submittedAt,
    updatedBy: DEP.specifiedVesselTransportMeans.mmoId,
    submittedAt,
    submittedBy: DEP.specifiedVesselTransportMeans.mmoId,
    completedAt: toDate(
      ARR.fishingActivities[0].occurrence ??
        ARR.creation ??
        FO.creation ??
        DEP.creation
    ),
    completedBy: DEP.specifiedVesselTransportMeans.mmoId
  }
}

export async function mainLoop(filename) {
  const successfulIds = []
  const errorReport = []
  const reportFilename = `${filename.replace(/\.json$/i, '')}_MigrationReport_${new Date().toISOString().replace(/[:.]/g, '-')}.json`
  let status = 'completed'
  let data
  let portLookup

  try {
    data = await getJsonBlob(filename)
    if (!Array.isArray(data)) {
      throw new Error('Migration input must contain a JSON array')
    }
  } catch (err) {
    errorReport.push({
      Error: `Failed to read file ${filename}`,
      message: err.message
    })
    status = 'failed'
  }

  if (status !== 'failed') {
    try {
      const portMap = await getJsonBlob('p0data.json')
      if (!Array.isArray(portMap)) {
        throw new Error('p0data.json must contain a JSON array')
      }
      portLookup = Object.fromEntries(
        portMap.map((port) => [port.id, port.name])
      )
    } catch (err) {
      errorReport.push({
        Error: 'Failed to read port lookup file p0data.json',
        message: err.message
      })
      status = 'failed'
    }
  }

  if (status !== 'failed') {
    const euIds = [
      ...new Set(
        data.map((doc) => doc.specifiedFishingTrip?.euTripId).filter(Boolean)
      )
    ]

    for (const euId of euIds) {
      const depDocs = data
        .filter(
          (d) =>
            d.specifiedFishingTrip?.euTripId === euId &&
            d.fishingActivities?.[0]?.type === 'DEPARTURE'
        )
        .sort((a, b) => toDate(a.creation) - toDate(b.creation))

      const foDocs = data
        .filter(
          (d) =>
            d.specifiedFishingTrip?.euTripId === euId &&
            d.fishingActivities?.[0]?.type === 'FISHING_OPERATION'
        )
        .sort((a, b) => toDate(a.creation) - toDate(b.creation))

      const arrDocs = data
        .filter(
          (d) =>
            d.specifiedFishingTrip?.euTripId === euId &&
            d.fishingActivities?.[0]?.type === 'ARRIVAL'
        )
        .sort((a, b) => toDate(a.creation) - toDate(b.creation))

      const versionCount = Math.max(
        depDocs.length,
        foDocs.length,
        arrDocs.length
      )

      for (let i = 0; i < versionCount; i++) {
        const recordId = `${euId}_v${i + 1}`
        const departure = depDocs[Math.min(i, depDocs.length - 1)]
        const fishingOperation = foDocs[Math.min(i, foDocs.length - 1)]
        const arrival = arrDocs[Math.min(i, arrDocs.length - 1)]

        try {
          const output = await createCatchRecord(
            i + 1,
            departure,
            fishingOperation,
            arrival,
            portLookup
          )

          await upload(`${euId}_v${i + 1}`, output)
          successfulIds.push(recordId)
        } catch (err) {
          errorReport.push({
            Error: `Failed to migrate ${recordId}`,
            message: err.message
          })
        }
      }
    }
  }

  let reportSaved = true
  try {
    await upload(reportFilename, {
      'Successful Migrations': successfulIds,
      Errors: errorReport
    })
  } catch (err) {
    reportSaved = false
    errorReport.push({
      Error: `Failed to save migration report ${reportFilename}`,
      message: err.message
    })
  }

  if (status !== 'failed' && errorReport.length > 0) {
    status = 'completed_with_errors'
  }

  return {
    status,
    message:
      status === 'failed'
        ? errorReport[0].message
        : status === 'completed_with_errors'
          ? `Migration completed with ${errorReport.length} error(s): ${errorReport[0].message ?? errorReport[0].Error}`
          : `Migration completed successfully for ${successfulIds.length} record(s).`,
    successfulMigrations: successfulIds,
    errors: errorReport,
    reportFile: reportFilename,
    reportSaved
  }
}
