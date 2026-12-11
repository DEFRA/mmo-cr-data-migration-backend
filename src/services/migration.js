const fs = require('fs');
const {
  S3Client,
  PutObjectCommand,
  GetObjectCommand
} = require("@aws-sdk/client-s3");

const s3Client = new S3Client({
  region: "eu-west-2"
});

const bucketName = process.env.AWS_BUCKET_NAME;

async function upload(objectKey, input) {
  await s3Client.send(
    new PutObjectCommand({
      Bucket: bucketName,
      Key: objectKey,
      Body: JSON.stringify(input),
      ContentType: "application/json"
    })
  );

  console.log(`Uploaded ${objectKey}`);
}

async function getJsonBlob(objectKey) {
  const response = await s3Client.send(
    new GetObjectCommand({
      Bucket: bucketName,
      Key: objectKey
    })
  );

  const text = await response.Body.transformToString();
  return JSON.parse(text);
}


// functionality of migration


function formatMongoDate(mongoDate) {
  const d = new Date(mongoDate.$date);

  return [
    String(d.getUTCDate()).padStart(2, '0'),
    String(d.getUTCMonth() + 1).padStart(2, '0'),
    String(d.getUTCFullYear()).slice(-2)
  ].join('') +
  '-' +
  [
    String(d.getUTCHours()).padStart(2, '0'),
    String(d.getUTCMinutes()).padStart(2, '0'),
    String(d.getUTCSeconds()).padStart(2, '0')
  ].join('');
}

function mapSpeciesCaught(catch_) {
    const id = catch_.species.mmoId;

    return {
        id,
        faoCodeSnapshot: catch_.species.code,
        nameSnapshot: "", // to be done later: speciesNameLookup[id?.toUpperCase()] ?? null,

        weightAboveMinimumKg:
            catch_.catchType !== "DISCARDED" &&
            catch_.specifiedSizeDistribution === "LSC"
                ? catch_.weightInKg
                : 0,

        weightBelowMinimumKg:
            catch_.catchType !== "DISCARDED" &&
            catch_.specifiedSizeDistribution === "BMS"
                ? catch_.weightInKg
                : 0,

        weightLegallyDiscardedKg:
            catch_.catchType === "DISCARDED"
                ? catch_.weightInKg
                : 0,

        weightPrecision: "oneDecimalPoint"
    };
}

async function createCatchRecord(version, DEP, FO, ARR, created_date) {

  const speciesCaught = ARR.fishingActivities
    .flatMap(activity => activity.specifiedCatches)
    .filter(catch_ => catch_.catchType === "KEPT_IN_NET")
    .map(mapSpeciesCaught);

  const gears = FO.fishingActivities
      .filter(activity => activity.type === "FISHING_OPERATION")
      .map(activity => ({
          id: activity.specifiedFishingGears?.[0]?.mmoId?.split("|")[0],
          codeSnapshot: activity.specifiedFishingGears?.[0]?.type,
          speciesCaught: (activity.specifiedCatches ?? [])
              .filter(catch_ =>
                  ["ONBOARD", "DISCARDED"].includes(catch_.catchType)
              )
              .map(mapSpeciesCaught)
      }));

  const startedAndFinishedToday =
    DEP?.fishingActivities?.[0]?.occurrence ===
    ARR?.fishingActivities?.[0]?.occurrence;

  const depLocationId = DEP?.fishingActivities?.[0]
    ?.relatedFLUXLocations
    ?.find(location => location.scheme === "LOCATION")
    ?.mmoId ?? null;

  const depLocationCode= DEP?.fishingActivities?.[0]
    ?.relatedFLUXLocations
    ?.find(location => location.scheme === "LOCATION")
    ?._id ?? null;

  const arrLocationId = ARR?.fishingActivities?.[0]
    ?.relatedFLUXLocations
    ?.find(location => location.scheme === "LOCATION")
    ?.mmoId ?? null;

  const arrLocationCode = ARR?.fishingActivities?.[0]
    ?.relatedFLUXLocations
    ?.find(location => location.scheme === "LOCATION")
    ?._id ?? null;

  const VSR = ARR ?? FO ?? DEP;

  port_map = await getJsonBlob("p0data.json")

  const portLookup = Object.fromEntries(
      port_map.map(g => [g.id, g.name])
  );

  port_map = [
  {
    id: "5baffc07-b927-4090-81f4-5c47811518d7",
    name: "THE PORT"
  }
  ]

  const vesselLookup = Object.fromEntries(
      port_map.map(g => [g.id, g.name])
  );

  return {
    _id: `${DEP.specifiedFishingTrip.euTripId}_v${version}`,
    schemaVersion: 1,
    catchRecordReference: `${VSR.specifiedVesselTransportMeans.registrationVesselCountry}-${VSR.specifiedVesselTransportMeans.ids.cfr}-${formatMongoDate(created_date)}`,
    ownerUserId: DEP.specifiedVesselTransportMeans.mmoId,
    status: "SUBMITTED",
    version: 1,
    numberOfSubmissions: version,
    hasUnsubmittedChanges: false,

    vessel: {
      id: VSR.specifiedVesselTransportMeans.mmoId,
      rssSnapshot: VSR.specifiedVesselTransportMeans.ids.cfr.replace(/^.{3}/, "RSS"),
      nameSnapshot: VSR.specifiedVesselTransportMeans.name,
      externalMarkSnapshot: "",
      lengthOverallMetresSnapshot: ""
    },

    trip: {
      startedAndFinishedToday: startedAndFinishedToday,
      dateStarted: DEP.fishingActivities[0].occurrence,
      dateEnded: ARR.fishingActivities[0].occurrence,

      departurePort: {
        id: depLocationId,
        codeSnapshot: depLocationCode,
        nameSnapshot: portLookup[depLocationId]
      },

      returnPort: {
        id: arrLocationId,
        codeSnapshot: arrLocationCode,
        nameSnapshot:  portLookup[arrLocationId]
      }
    },

    pairFishing: {
      enabled: false,
      pairVessel: null,
      pairSkipperName: null
    },

    gears: gears,

    speciesNotLanded: speciesCaught,

    artifacts: [],

    createdAt: created_date,
    createdBy: DEP.specifiedVesselTransportMeans.mmoId,
    updatedAt: DEP.creation,
    updatedBy: DEP.specifiedVesselTransportMeans.mmoId,
    submittedAt: DEP.creation,
    submittedBy: DEP.specifiedVesselTransportMeans.mmoId,
    completedAt: DEP.creation,
    completedBy: DEP.specifiedVesselTransportMeans.mmoId
  };
}

export async function mainLoop(filename) {

  let successfulIds = []
  let errorReport = []
  const errorReportname = `${filename}_MigrationReport_${new Date().toISOString().replace(/[:.]/g, '-')}`;

  //file open
  try {
    const data = await getJsonBlob(filename);
  } catch (err) {
    console.error("Failed to read file:", err.message);
    await upload(errorReportname,output);
    return None
  }

  //Generate a distinct list of id's to loop through
  const euIds = [...new Set(data.map(doc => doc.specifiedFishingTrip?.euTripId))];
  console.log(`ID list generated: ${euIds}`);

  for (const euId of euIds) {

    console.log(euId);

    const depDocs = data
      .filter(d => d.specifiedFishingTrip?.euTripId === euId && d.fishingActivities?.[0]?.type === "DEPARTURE")
      .sort((a, b) => new Date(a.creation.$date) - new Date(b.creation.$date));

    const foDocs = data
      .filter(d => d.specifiedFishingTrip?.euTripId === euId && d.fishingActivities?.[0]?.type === "FISHING_OPERATION")
      .sort((a, b) => new Date(a.creation.$date) - new Date(b.creation.$date));

    const arrDocs = data
      .filter(d => d.specifiedFishingTrip?.euTripId === euId && d.fishingActivities?.[0]?.type === "ARRIVAL")
      .sort((a, b) => new Date(a.creation.$date) - new Date(b.creation.$date));

    console.log("Documents found")
    console.log(depDocs)

    for (let i = 0; i < Math.max(depDocs.length,arrDocs.length,arrDocs.length) ; i++) {
      let output;
      let uploadSucceeded = false;
      let databaseSucceeded = false;
      const recordId = `${euId}_v${i + 1}`;

      try {
        output = await createCatchRecord(i+1,depDocs[Math.min(i, depDocs.length - 1)],foDocs[Math.min(i, depDocs.length - 1)],arrDocs[Math.min(i, depDocs.length - 1)],depDocs[0].creation)
        // console.log(output)
      } catch(err) {
        console.error(`createCatchRecord failed for ${recordId}`, err);
        errorReport.push({"Error":`unable to transform ${recordId}`,"record":[depDocs[Math.min(i, depDocs.length - 1)],foDocs[Math.min(i, depDocs.length - 1)],arrDocs[Math.min(i, depDocs.length - 1)]]});
        continue;
      }

      try { 
        await upload(`${euId}_v${i+1}`,output);
        uploadSucceeded = true;
      } catch(err) {
        console.error(`database save failed for ${recordId}`, err);
        errorReport.push({"Error":`unable to upload to s3 ${recordId}`,"record":output});
      }

      if (i = Math.max(depDocs.length,arrDocs.length,arrDocs.length)-1) {
        try {
        console.log("To database");
      } catch(err) {
        console.error(`database save failed for ${recordId}`, err);
      }
      }

      if (
        uploadSucceeded &&
        (
            i !== Math.max(depDocs.length, foDocs.length, arrDocs.length) - 1 ||
            databaseSucceeded
        )
      ) {
        successfulIds.push(recordId);
      }
      
    }

    await upload(errorReportname,{"Successful Migrations":successfulIds,"Errors":errorReport});

}}

async function grabBlob() {console.log(await getJsonBlob("GBR-TRP-SDS-60001_v1"));}
