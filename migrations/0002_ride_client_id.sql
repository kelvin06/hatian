-- The client's key for one "create ride" action, so a retried request does not add a second ride.
-- Rides made before this migration keep NULL, which never collides in a unique index.
ALTER TABLE rides ADD COLUMN client_id TEXT;
CREATE UNIQUE INDEX idx_rides_created_by_client_id ON rides (created_by, client_id);
