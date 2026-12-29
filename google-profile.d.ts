type Location = {
  operation_name: string | null;
  location_address: string | null;
  address_line?: string | null;
  city: string | null;
  zipcode: string | null;
  removed_from_source?: boolean;
};
declare function daycareGoogleProfile(
  facility: Location,
  listing?: { id: string; name: string; address: string },
): { href: string; label: string } | null;
export = daycareGoogleProfile;
