-- Deliberately fictional, two points straddling the antimeridian. Not for navigation.
CREATE TABLE tbl_header(current_airac TEXT, revision TEXT);
INSERT INTO tbl_header VALUES ('9999', 'synthetic');
CREATE TABLE tbl_airports(airport_identifier TEXT, airport_name TEXT, area_code TEXT, iata_ata_designator TEXT,
                          airport_ref_latitude REAL, airport_ref_longitude REAL);
INSERT INTO tbl_airports VALUES ('TEST', 'Test field', 'ZZ', 'TST', 0, 179);
CREATE TABLE tbl_runways(airport_identifier TEXT, runway_identifier TEXT);
CREATE TABLE tbl_enroute_waypoints(waypoint_identifier TEXT, waypoint_name TEXT, waypoint_type TEXT, area_code TEXT,
                                   waypoint_usage TEXT, waypoint_latitude REAL, waypoint_longitude REAL);
INSERT INTO tbl_enroute_waypoints VALUES ('EAST', 'East', '', 'ZZ', '', 0, 179), ('WEST', 'West', '', 'ZZ', '', 0, -179);
CREATE TABLE tbl_enroute_airways(route_identifier TEXT, seqno INTEGER, waypoint_identifier TEXT, waypoint_latitude REAL,
                                 waypoint_longitude REAL, direction_restriction TEXT, outbound_course REAL,
                                 inbound_course REAL, area_code TEXT, icao_code TEXT, route_type TEXT);
INSERT INTO tbl_enroute_airways VALUES ('X1', 1, 'EAST', 0, 179, '', 90, 90, 'ZZ', 'ZZ', ''),
                                       ('X1', 2, 'WEST', 0, -179, '', 90, 90, 'ZZ', 'ZZ', '');
CREATE TABLE tbl_vhfnavaids(vor_identifier TEXT, vor_name TEXT, vor_latitude REAL, vor_longitude REAL);
CREATE TABLE tbl_enroute_ndbnavaids(ndb_identifier TEXT, ndb_name TEXT, ndb_latitude REAL, ndb_longitude REAL);
