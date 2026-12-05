-- Additive TV2/TV3 integration: immutable early-stop record and authorized transition.
USE n01sport_dev;

CREATE TABLE IF NOT EXISTS booking_early_stops (
  booking_id BIGINT PRIMARY KEY,
  stopped_by BIGINT NOT NULL,
  stopped_at DATETIME(6) NOT NULL,
  reason VARCHAR(1000) NOT NULL,
  FOREIGN KEY (booking_id) REFERENCES bookings(id),
  FOREIGN KEY (stopped_by) REFERENCES users(id),
  CHECK (CHAR_LENGTH(TRIM(reason)) BETWEEN 1 AND 1000)
) ENGINE=InnoDB;

DELIMITER $$
DROP TRIGGER IF EXISTS booking_early_stops_insert_guard$$
CREATE TRIGGER booking_early_stops_insert_guard BEFORE INSERT ON booking_early_stops FOR EACH ROW
BEGIN
  DECLARE v_status VARCHAR(24);
  DECLARE v_facility BIGINT;
  DECLARE v_start DATETIME(6);
  DECLARE v_end DATETIME(6);
  DECLARE v_now DATETIME(6) DEFAULT UTC_TIMESTAMP(6);
  SELECT b.status,c.facility_id,b.start_at,b.end_at INTO v_status,v_facility,v_start,v_end
    FROM bookings b JOIN courts c ON c.id=b.court_id WHERE b.id=NEW.booking_id;
  IF v_status IS NULL OR v_status<>'CHECKED_IN' OR v_now<v_start OR v_now>=v_end
    OR NEW.stopped_at<v_start OR NEW.stopped_at>v_now OR NEW.stopped_at>=v_end
    OR NOT (has_effective_role(NEW.stopped_by,'OWNER',NULL,v_now)
      OR has_effective_role(NEW.stopped_by,'FACILITY_MANAGER',v_facility,v_now)
      OR (has_effective_role(NEW.stopped_by,'STAFF',v_facility,v_now) AND EXISTS (
        SELECT 1 FROM facility_staff_assignments a JOIN employees e ON e.id=a.employee_id
        WHERE e.user_id=NEW.stopped_by AND e.status='ACTIVE' AND a.facility_id=v_facility
          AND a.position_code='RECEPTIONIST' AND a.starts_at<=v_now AND (a.ends_at IS NULL OR a.ends_at>v_now)))) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Early stop requires an authorized receptionist and an in-progress booking';
  END IF;
END$$
DROP TRIGGER IF EXISTS booking_early_stops_update_guard$$
CREATE TRIGGER booking_early_stops_update_guard BEFORE UPDATE ON booking_early_stops FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Early-stop history is immutable';
END$$
DROP TRIGGER IF EXISTS booking_early_stops_delete_guard$$
CREATE TRIGGER booking_early_stops_delete_guard BEFORE DELETE ON booking_early_stops FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Early-stop history is immutable';
END$$
DROP PROCEDURE IF EXISTS tv2_stop_early$$
CREATE PROCEDURE tv2_stop_early(IN p_booking BIGINT,IN p_actor BIGINT,IN p_reason TEXT)
SQL SECURITY DEFINER
BEGIN
  DECLARE v_court BIGINT;
  DECLARE v_lock BIGINT;
  DECLARE v_status VARCHAR(24);
  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;
  IF CHAR_LENGTH(TRIM(COALESCE(p_reason,''))) NOT BETWEEN 1 AND 1000 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='An early-stop reason is required';
  END IF;
  SET TRANSACTION ISOLATION LEVEL READ COMMITTED;
  START TRANSACTION;
  SELECT court_id INTO v_court FROM bookings WHERE id=p_booking;
  SELECT id INTO v_lock FROM courts WHERE id=v_court FOR UPDATE;
  SELECT status INTO v_status FROM bookings WHERE id=p_booking FOR UPDATE;
  IF v_status IS NULL OR v_status<>'CHECKED_IN' OR EXISTS (SELECT 1 FROM booking_early_stops WHERE booking_id=p_booking) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Booking is not eligible for a new early-stop operation';
  END IF;
  INSERT INTO booking_early_stops(booking_id,stopped_by,stopped_at,reason)
    VALUES(p_booking,p_actor,UTC_TIMESTAMP(6),TRIM(p_reason));
  UPDATE bookings SET status='COMPLETED',handled_by=p_actor,operations_note=TRIM(p_reason) WHERE id=p_booking;
  INSERT INTO audit_logs(actor_id,action,entity_type,entity_key,details)
    VALUES(p_actor,'BOOKING_STOPPED_EARLY','booking',CAST(p_booking AS CHAR),JSON_OBJECT('reason',TRIM(p_reason)));
  COMMIT;
  SELECT booking_id,stopped_at FROM booking_early_stops WHERE booking_id=p_booking;
END$$
DELIMITER ;

DELIMITER $$
DROP TRIGGER IF EXISTS bookings_validate_transition$$
CREATE TRIGGER bookings_validate_transition BEFORE UPDATE ON bookings FOR EACH ROW
BEGIN
    DECLARE v_now DATETIME(6) DEFAULT UTC_TIMESTAMP(6);
    IF NOT (NEW.code <=> OLD.code AND NEW.customer_id <=> OLD.customer_id AND NEW.court_id <=> OLD.court_id
        AND NEW.series_id <=> OLD.series_id AND NEW.start_at <=> OLD.start_at AND NEW.end_at <=> OLD.end_at
        AND NEW.court_fee <=> OLD.court_fee AND NEW.discount_amount <=> OLD.discount_amount
        AND NEW.amount_due <=> OLD.amount_due AND NEW.created_at <=> OLD.created_at AND NEW.expires_at <=> OLD.expires_at) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Booking quote and schedule are immutable';
    END IF;
    IF NEW.status <> OLD.status AND NEW.status IN ('CHECKED_IN','NO_SHOW','COMPLETED')
       AND (EXISTS (SELECT 1 FROM booking_cancellation_requests q WHERE q.booking_id=OLD.id AND q.status='PENDING')
         OR EXISTS (SELECT 1 FROM court_blocks cb WHERE cb.court_id=OLD.court_id AND cb.incident_id IS NOT NULL
                    AND cb.released_at IS NULL AND cb.starts_at<OLD.end_at AND OLD.start_at<cb.ends_at
                    AND NOT EXISTS (SELECT 1 FROM booking_cancellation_requests q WHERE q.booking_id=OLD.id
                                    AND q.incident_id=cb.incident_id AND q.status='REJECTED'))) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Resolve the court incident before recording attendance';
    END IF;
    IF NEW.status <> OLD.status AND NOT (
       (NEW.status = 'CONFIRMED' AND OLD.status = 'PENDING_PAYMENT' AND v_now < OLD.expires_at
          AND OLD.amount_due = (SELECT COALESCE(SUM(amount),0) FROM payments WHERE booking_id=OLD.id
                                AND status='SUCCEEDED' AND received_at < OLD.expires_at)
          AND OLD.court_fee = (SELECT COALESCE(SUM(line_amount),-1) FROM booking_price_lines WHERE booking_id=OLD.id)
          AND (OLD.discount_amount=0 OR EXISTS (SELECT 1 FROM promotion_usages WHERE booking_id=OLD.id
               AND status='HELD' AND discount_amount=OLD.discount_amount)))
       OR (NEW.status = 'EXPIRED' AND OLD.status = 'PENDING_PAYMENT' AND v_now >= OLD.expires_at)
       OR (NEW.status = 'CANCELLED' AND OLD.status IN ('PENDING_PAYMENT','CONFIRMED')
          AND v_now <= DATE_SUB(OLD.start_at, INTERVAL 12 HOUR)
          AND (OLD.status <> 'PENDING_PAYMENT' OR v_now < OLD.expires_at))
       OR (NEW.status = 'CANCELLED' AND OLD.status='CONFIRMED' AND v_now < OLD.start_at
          AND has_effective_role(NEW.handled_by,'OWNER',NULL,v_now)
          AND EXISTS (SELECT 1 FROM refund_requests q JOIN payments p ON p.id=q.payment_id
                     WHERE p.booking_id=OLD.id AND q.status='APPROVED'))
       OR (NEW.status='CANCELLED' AND OLD.status IN ('PENDING_PAYMENT','CONFIRMED','CHECKED_IN')
          AND has_effective_role(NEW.handled_by,'OWNER',NULL,v_now)
          AND EXISTS (SELECT 1 FROM booking_cancellation_requests q WHERE q.booking_id=OLD.id
                      AND q.status='APPROVED' AND q.decided_by=NEW.handled_by))
       OR (NEW.status = 'CHECKED_IN' AND OLD.status = 'CONFIRMED'
          AND v_now BETWEEN DATE_SUB(OLD.start_at,INTERVAL 15 MINUTE) AND DATE_ADD(OLD.start_at,INTERVAL 15 MINUTE))
       OR (NEW.status = 'NO_SHOW' AND OLD.status = 'CONFIRMED' AND v_now > DATE_ADD(OLD.start_at,INTERVAL 15 MINUTE))
       OR (NEW.status = 'COMPLETED' AND OLD.status = 'CHECKED_IN' AND (v_now >= OLD.end_at OR EXISTS (SELECT 1 FROM booking_early_stops s WHERE s.booking_id=OLD.id AND s.stopped_by=NEW.handled_by AND s.stopped_at<=v_now AND s.stopped_at>=OLD.start_at)))
    ) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Invalid booking state transition';
    END IF;
END$$
DELIMITER ;

-- Account for actual use after an early stop; paid schedule remains immutable.
CREATE OR REPLACE SQL SECURITY INVOKER VIEW vw_court_utilization
(court_id,usage_date,used_minutes,available_minutes,booking_count) AS
WITH RECURSIVE
report_limit AS (
    SELECT DATE(UTC_TIMESTAMP()+INTERVAL 7 HOUR) AS last_day
), source_dates AS (
    SELECT MIN(valid_from) AS first_day FROM court_hours
    UNION ALL SELECT DATE(MIN(start_at)+INTERVAL 7 HOUR) FROM bookings
), months (first_of_month) AS (
    SELECT CAST(DATE_FORMAT(MIN(first_day),'%Y-%m-01') AS DATE) FROM source_dates
    UNION ALL
    SELECT DATE_ADD(first_of_month,INTERVAL 1 MONTH) FROM months,report_limit
    WHERE DATE_ADD(first_of_month,INTERVAL 1 MONTH)<=last_day
), digits (n) AS (
    SELECT 0 UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4
    UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9
), day_offsets AS (
    SELECT a.n+10*b.n AS n FROM digits a CROSS JOIN digits b WHERE a.n+10*b.n<=30
), candidate_days AS (
    SELECT DATE_ADD(m.first_of_month,INTERVAL d.n DAY) AS day
    FROM months m CROSS JOIN day_offsets d
    WHERE d.n<DAY(LAST_DAY(m.first_of_month))
), report_days AS (
    SELECT day,CAST(day AS DATETIME)-INTERVAL 7 HOUR AS begin_utc,
           CAST(day AS DATETIME)+INTERVAL 17 HOUR AS end_utc
    FROM candidate_days,report_limit WHERE day<=last_day
), open_hours AS (
    SELECT h.id,h.court_id,c.facility_id,d.day,
           TIMESTAMP(d.day,h.opens_at)-INTERVAL 7 HOUR AS opens_utc,
           TIMESTAMP(d.day,h.closes_at)-INTERVAL 7 HOUR AS closes_utc
    FROM court_hours h JOIN courts c ON c.id=h.court_id JOIN report_days d
      ON d.day>=h.valid_from AND (h.valid_to IS NULL OR d.day<h.valid_to)
      AND WEEKDAY(d.day)+1=h.weekday
), status_events AS (
    SELECT entity_type,entity_key,created_at AS starts,
           LEAD(created_at) OVER(PARTITION BY entity_type,entity_key ORDER BY created_at,id) AS ends,
           ROW_NUMBER() OVER(PARTITION BY entity_type,entity_key ORDER BY created_at,id) AS ordinal,
           JSON_UNQUOTE(JSON_EXTRACT(details,'$.status')) AS state
    FROM audit_logs WHERE action='AVAILABILITY_STATUS' AND entity_type IN ('courts','facilities')
), unavailable AS (
    SELECT court_id,NULL AS facility_id,starts_at AS starts,
           LEAST(ends_at,COALESCE(released_at,ends_at)) AS ends
    FROM court_blocks
    UNION ALL SELECT NULL,facility_id,starts_at,ends_at FROM facility_suspensions
    UNION ALL
    SELECT CASE WHEN entity_type='courts' THEN CAST(entity_key AS UNSIGNED) END,
           CASE WHEN entity_type='facilities' THEN CAST(entity_key AS UNSIGNED) END,starts,ends
    FROM status_events WHERE state<>'ACTIVE'
    UNION ALL
    SELECT CASE WHEN entity_type='courts' THEN CAST(entity_key AS UNSIGNED) END,
           CASE WHEN entity_type='facilities' THEN CAST(entity_key AS UNSIGNED) END,
           CAST('1000-01-01' AS DATETIME),starts
    FROM status_events WHERE ordinal=1
), clipped_outages AS (
    SELECT h.id,h.day,GREATEST(h.opens_utc,u.starts) AS starts,
           LEAST(h.closes_utc,COALESCE(u.ends,h.closes_utc)) AS ends
    FROM open_hours h JOIN unavailable u ON (u.court_id=h.court_id OR u.facility_id=h.facility_id)
      AND u.starts<h.closes_utc AND (u.ends IS NULL OR h.opens_utc<u.ends)
      AND (u.ends IS NULL OR u.starts<u.ends)
), previous_end AS (
    SELECT id,day,starts,ends,MAX(ends) OVER(PARTITION BY id,day ORDER BY starts,ends
             ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS previous_max
    FROM clipped_outages
), outage_duration AS (
    SELECT id,day,SUM(GREATEST(0,TIMESTAMPDIFF(MICROSECOND,
            GREATEST(starts,COALESCE(previous_max,starts)),ends))) AS micros
    FROM previous_end GROUP BY id,day
), capacity AS (
    SELECT h.court_id,h.day,FLOOR(SUM(TIMESTAMPDIFF(MICROSECOND,h.opens_utc,h.closes_utc)
            -COALESCE(u.micros,0))/60000000) AS mins
    FROM open_hours h LEFT JOIN outage_duration u ON u.id=h.id AND u.day=h.day
    GROUP BY h.court_id,h.day
), actual AS (
    SELECT b.court_id,d.day,FLOOR(SUM(CASE WHEN b.status='COMPLETED'
          THEN TIMESTAMPDIFF(MICROSECOND,GREATEST(b.start_at,d.begin_utc),LEAST(b.end_at,COALESCE(es.stopped_at,b.end_at),d.end_utc))
          ELSE 0 END)/60000000) AS mins,
          SUM(b.start_at>=d.begin_utc AND b.start_at<d.end_utc) AS bookings
    FROM bookings b LEFT JOIN booking_early_stops es ON es.booking_id=b.id JOIN report_days d ON b.start_at<d.end_utc AND d.begin_utc<b.end_at
    WHERE b.status IN ('CONFIRMED','CHECKED_IN','COMPLETED','NO_SHOW')
    GROUP BY b.court_id,d.day
), result_days AS (
    SELECT court_id,day FROM capacity
    UNION SELECT court_id,day FROM actual
)
SELECT d.court_id,d.day,COALESCE(a.mins,0),COALESCE(c.mins,0),COALESCE(a.bookings,0)
FROM result_days d LEFT JOIN actual a ON a.court_id=d.court_id AND a.day=d.day
LEFT JOIN capacity c ON c.court_id=d.court_id AND c.day=d.day;
