import type {
  FacilityRow,
  InspectionRow,
  ViolationRow,
} from "../src/queries.js";

const places = [
  ["Acorn & Finch Preschool", "Austin", "78704"],
  ["Bluebonnet Bay Learning House", "Austin", "78704"],
  ["Cedar Kite Child Care", "Austin", "78745"],
  ["Dandelion Grove School", "Austin", "78701"],
  ["Elm & Otter Early Learning", "Austin", "78745"],
  ["Firefly Orchard Day School", "Austin", "78731"],
  ["Golden Wren Preschool", "Austin", "78704"],
  ["Juniper Boat Daycare", "Austin", "78702"],
  ["Little Pecan Trail", "Austin", "78701"],
  ["Moonseed Schoolhouse", "Austin", "78702"],
  ["Painted Sky Playhouse", "Austin", "78704"],
  ["Tiny Lantern Grove", "Austin", "78731"],
  ["Cloudberry Learning House", "Dallas", "75201"],
  ["Sprout & Sparrow Preschool", "Houston", "77002"],
  ["Sunbeam Harbor Daycare", "San Antonio", "78205"],
  ["Wren & Willow Play School", "Fort Worth", "76102"],
];
const date = (daysAgo: number) =>
  new Date(Date.now() - daysAgo * 86400000).toISOString();
export type Entry = {
  facility: FacilityRow;
  inspections: InspectionRow[];
  violations: ViolationRow[];
};

// The aggregate displayed in the sample and the grade are computed from
// exactly the same fictional, dated ratings. No live requests or reviewer data.
function sampleReviews(row: Entry, stars: number[]) {
  const f = row.facility;
  row.facility.community!.push({
    kind: "google-reviews",
    profile: { id: "example_" + f.operation_number, name: f.operation_name!, address: f.location_address! },
    scoreUseApproved: true,
    ratings: stars.map((stars, i) => ({
      stars,
      sourceId: "sample-rating-" + i,
      contributorKey: "demo-parent-" + i,
      published: date(10 + i * 16),
      url: `https://example.test/${f.operation_number}/review/${i}`,
    })),
  });
}

export function inspect(row: Entry, days: number, risk?: string) {
  const id = String(row.inspections.length + 1);
  const operation_id = row.facility.operation_id;
  row.inspections.unshift({
    activity_id: id,
    operation_id,
    activity_date: date(days),
    activity_type: "Inspection",
    violation_found: risk ? "Y" : "N",
    raw: {},
  });
  if (!risk) return;
  const corrected = days > 0 && risk !== "High";
  const description =
    risk === "High"
      ? "Playground gate did not latch."
      : days
        ? "The emergency drill log was incomplete."
        : "The first aid kit was missing supplies.";
  row.violations.unshift({
    non_compliance_id: id,
    activity_id: id,
    operation_id,
    standard_risk_level: risk,
    standard_number_description:
      risk === "High"
        ? "Outdoor safety"
        : days
          ? "Emergency planning"
          : "First aid supplies",
    narrative: description,
    corrected_at_inspection: corrected ? "Y" : "N",
    corrected_date: corrected ? date(days) : null,
    date_correction_verified: corrected ? date(days - 3) : null,
    raw: {},
  });
}

function fixture([name, city, zip]: string[], i: number): Entry {
  const number = String(900001 + i);
  const street = 100 + i + " Example Grove";
  const row: Entry = {
    facility: {
      operation_number: number,
      operation_id: "fictional-" + number,
      operation_name: name,
      operation_type:
        i % 4 === 3 ? "Licensed Child-Care Home" : "Licensed Center",
      operation_status: "Y",
      temporarily_closed: i === 5 ? "YES" : "NO",
      address_line: street,
      location_address: street + ", " + city + ", TX " + zip,
      city,
      county: null,
      zipcode: zip,
      phone_number: null,
      total_capacity: i % 4 === 3 ? "10" : "72",
      licensed_to_serve_ages: "Infants,Toddlers,Pre-K",
      hours_of_operation: "7:30 am to 5:30 pm",
      days_of_operation: "Mon,Tue,Wed,Thu,Fri",
      type_of_issuance: null,
      issuance_date: date(900),
      adverse_action: "NO",
      corrective_action: "NO",
      website_address: null,
      source_url: null,
      raw: {},
      content_hash: "demo",
      removed_from_source: false,
      last_seen: date(0),
      community: [],
    },
    inspections: [],
    violations: [],
  };
  if (i === 0) {
    // Exercise a corrected violation followed by a clean inspection.
    for (const days of [659, 457, 297, 139, 15]) inspect(row, days, days === 139 ? "Medium" : undefined);
    sampleReviews(row, [...Array(28).fill(5), ...Array(9).fill(4), 3]);
    return row;
  }
  if (i === 3) return row; // Unscored placeholder.
  for (const days of [510, 340, 155, 15]) {
    inspect(
      row,
      days + i,
      days === 15 ? [undefined, "Low", "High", "Medium"][i % 4] : undefined,
    );
  }
  if (i % 2 === 0) {
    sampleReviews(row, [5, 5, 4]);
    for (let j = 0; j < 3; j++) {
      const common = {
        published: date(45 + j),
        contributorKey: String(j),
      };
      row.facility.community!.push({
        ...common,
        url: `https://www.reddit.com/r/fictional_daycare_demo/comments/demo${number}/sample/democomment${j}/`,
        sourceId: "post" + j,
        kind: "reddit",
        sentiment: j === 2 ? "mixed" : "positive",
      });
    }
  }
  return row;
}

export function seed() {
  return places.map(fixture);
}
