function facilityScope(req, res, next) {
  if (!req.user) {
    return next();
  }
  const scopedFacilities = (req.user.roles || [])
    .filter((r) => r.facility_id != null)
    .map((r) => Number(r.facility_id));

  req.scopedFacilityIds = Array.from(new Set(scopedFacilities));
  return next();
}

module.exports = { facilityScope };
