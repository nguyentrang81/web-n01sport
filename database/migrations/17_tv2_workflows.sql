-- 17 Quy trình đặt sân, sự cố và hoàn tiền của TV2
USE n01sport_dev;

ALTER TABLE court_blocks
    ADD COLUMN incident_id BIGINT NULL,
    ADD COLUMN estimated_reopen_at DATETIME(6) NULL,
    ADD CONSTRAINT fk_court_blocks_incident FOREIGN KEY (incident_id) REFERENCES technical_tickets(id),
    ADD UNIQUE KEY uq_court_blocks_incident (incident_id);

CREATE TABLE booking_cancellation_requests (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    booking_id BIGINT NOT NULL,
    incident_id BIGINT NOT NULL,
    requested_by BIGINT NOT NULL,
    decided_by BIGINT,
    reason TEXT NOT NULL,
    decision_reason TEXT,
    status VARCHAR(20) COLLATE utf8mb4_0900_bin NOT NULL DEFAULT 'PENDING',
    requested_at DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    decided_at DATETIME(6),
    FOREIGN KEY (booking_id) REFERENCES bookings(id),
    FOREIGN KEY (incident_id) REFERENCES technical_tickets(id),
    FOREIGN KEY (requested_by) REFERENCES users(id),
    FOREIGN KEY (decided_by) REFERENCES users(id),
    CHECK (status IN ('PENDING','APPROVED','REJECTED')),
    CHECK (TRIM(reason)<>''),
    CHECK ((status='PENDING' AND decided_by IS NULL AND decided_at IS NULL)
           OR (status<>'PENDING' AND decided_by IS NOT NULL AND decided_at IS NOT NULL)),
    UNIQUE KEY uq_cancellation_active ((CASE WHEN status IN ('PENDING','APPROVED') THEN booking_id END))
) ENGINE=InnoDB;

ALTER TABLE refund_requests
    ADD COLUMN cancellation_id BIGINT NULL,
    ADD CONSTRAINT fk_refund_requests_cancellation FOREIGN KEY (cancellation_id) REFERENCES booking_cancellation_requests(id),
    ADD UNIQUE KEY uq_refund_requests_cancellation_payment (cancellation_id,payment_id);

DELIMITER $$

DROP PROCEDURE IF EXISTS hold_booking$$
CREATE PROCEDURE hold_booking(
    IN p_code VARCHAR(32), IN p_customer BIGINT, IN p_court BIGINT, IN p_series BIGINT,
    IN p_start DATETIME(6), IN p_end DATETIME(6), IN p_promotion_version BIGINT, IN p_redemption BIGINT
)
SQL SECURITY DEFINER
BEGIN
    DECLARE v_started BOOL DEFAULT FALSE;
    DECLARE v_now DATETIME(6);
    DECLARE v_facility BIGINT;
    DECLARE v_court_facility BIGINT;
    DECLARE v_facility_status VARCHAR(20);
    DECLARE v_court_status VARCHAR(24);
    DECLARE v_customer_user BIGINT;
    DECLARE v_local DATETIME(6);
    DECLARE v_cursor DATETIME(6);
    DECLARE v_day DATE;
    DECLARE v_daytime TIME(6);
    DECLARE v_open_end DATETIME(6);
    DECLARE v_price_end DATETIME(6);
    DECLARE v_segment_end DATETIME(6);
    DECLARE v_rate DECIMAL(14,0);
    DECLARE v_line DECIMAL(14,0);
    DECLARE v_price_id BIGINT;
    DECLARE v_total DECIMAL(14,0) DEFAULT 0;
    DECLARE v_discount DECIMAL(14,0) DEFAULT 0;
    DECLARE v_quote JSON DEFAULT (JSON_ARRAY());
    DECLARE v_promo BIGINT;
    DECLARE v_promo_facility BIGINT;
    DECLARE v_promo_enabled BOOL;
    DECLARE v_promo_type VARCHAR(12);
    DECLARE v_promo_value DECIMAL(14,2);
    DECLARE v_promo_limit INT;
    DECLARE v_voucher BIGINT;
    DECLARE v_old_booking BIGINT;
    DECLARE v_booking BIGINT;
    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        IF v_started THEN ROLLBACK; END IF;
        RESIGNAL;
    END;

    SET TRANSACTION ISOLATION LEVEL READ COMMITTED;
    START TRANSACTION;
    SET v_started=TRUE;
    SELECT c.facility_id INTO v_facility FROM courts c WHERE c.id=p_court;
    SELECT status INTO v_facility_status FROM facilities WHERE id=v_facility FOR SHARE;
    SELECT facility_id,status INTO v_court_facility,v_court_status FROM courts WHERE id=p_court FOR UPDATE;
    SET v_now=UTC_TIMESTAMP(6);
    SELECT c.user_id INTO v_customer_user
    FROM customers c JOIN users u ON u.id=c.user_id AND u.status='ACTIVE' WHERE c.id=p_customer;

    IF NULLIF(TRIM(p_code),'') IS NULL OR p_start IS NULL OR p_end IS NULL
       OR p_start <= v_now OR p_start >= p_end OR v_customer_user IS NULL
       OR v_facility_status IS NULL OR v_facility_status <> 'ACTIVE'
       OR v_court_status <> 'ACTIVE' OR NOT (v_court_facility <=> v_facility) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Invalid customer, court, facility or booking period';
    END IF;
    IF DATE(p_start+INTERVAL 7 HOUR)<>DATE(p_end+INTERVAL 7 HOUR)
       OR TIME_TO_SEC(TIME(p_start+INTERVAL 7 HOUR))<14400
       OR TIME_TO_SEC(TIME(p_end+INTERVAL 7 HOUR))>79200
       OR MOD(TIME_TO_SEC(TIME(p_start+INTERVAL 7 HOUR)),1800)<>0
       OR MOD(TIME_TO_SEC(TIME(p_end+INTERVAL 7 HOUR)),1800)<>0 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Bookings use half-hour slots from 04:00 to 22:00';
    END IF;
    IF p_series IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM booking_series s JOIN coach_profiles cp ON cp.id=s.coach_profile_id
        WHERE s.id=p_series AND cp.customer_id=p_customer
          AND has_effective_role(v_customer_user,'COACH',cp.facility_id,v_now)
          AND DATE(p_start+INTERVAL 7 HOUR) BETWEEN s.first_date AND s.last_date
    ) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Eligible coach series is required';
    END IF;
    IF EXISTS (SELECT 1 FROM bookings b WHERE b.court_id=p_court AND b.start_at<p_end AND p_start<b.end_at
        AND (b.status IN ('CONFIRMED','CHECKED_IN','COMPLETED') OR (b.status='PENDING_PAYMENT' AND b.expires_at>v_now)))
        OR EXISTS (SELECT 1 FROM court_blocks b WHERE b.court_id=p_court AND b.starts_at<p_end
            AND p_start<LEAST(b.ends_at,COALESCE(b.released_at,b.ends_at))
            AND b.starts_at<LEAST(b.ends_at,COALESCE(b.released_at,b.ends_at)))
        OR EXISTS (SELECT 1 FROM facility_suspensions f WHERE f.facility_id=v_facility AND f.starts_at<p_end
            AND (f.ends_at IS NULL OR p_start<f.ends_at)) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Booking conflicts with another booking or unavailable period';
    END IF;

    SET v_cursor=p_start;
    WHILE v_cursor<p_end DO
        SET v_local=v_cursor+INTERVAL 7 HOUR;
        SET v_day=DATE(v_local);
        SET v_daytime=TIME(v_local);
        SELECT MAX(TIMESTAMP(v_day,closes_at)-INTERVAL 7 HOUR) INTO v_open_end FROM court_hours
        WHERE court_id=p_court AND weekday=WEEKDAY(v_day)+1 AND valid_from<=v_day
          AND (valid_to IS NULL OR v_day<valid_to) AND opens_at<=v_daytime AND v_daytime<closes_at;
        SET v_price_id=NULL;
        SELECT id,hourly_rate,TIMESTAMP(v_day,ends_time)-INTERVAL 7 HOUR
          INTO v_price_id,v_rate,v_price_end
        FROM court_prices WHERE court_id=p_court AND weekday=WEEKDAY(v_day)+1 AND valid_from<=v_day
          AND (valid_to IS NULL OR v_day<valid_to) AND starts_time<=v_daytime AND v_daytime<ends_time
          AND approval='APPROVED'
        ORDER BY id LIMIT 1;
        IF v_open_end IS NULL OR v_price_id IS NULL THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Booking must fit opening hours and approved prices';
        END IF;
        SET v_segment_end=LEAST(p_end,v_open_end,v_price_end);
        IF v_segment_end<=v_cursor THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Invalid opening or price segment';
        END IF;
        SET v_line=ROUND(v_rate*TIMESTAMPDIFF(MICROSECOND,v_cursor,v_segment_end)/3600000000);
        SET v_total=v_total+v_line;
        SET v_quote=JSON_ARRAY_APPEND(v_quote,'$',JSON_OBJECT(
            'price',v_price_id,'rate',v_rate,'start',v_cursor,'end',v_segment_end,'amount',v_line));
        SET v_cursor=v_segment_end;
    END WHILE;

    IF p_promotion_version IS NOT NULL THEN
        SELECT p.id,p.facility_id,p.is_enabled,v.discount_type,v.discount_value,v.usage_limit
          INTO v_promo,v_promo_facility,v_promo_enabled,v_promo_type,v_promo_value,v_promo_limit
        FROM promotion_versions v JOIN promotions p ON p.id=v.promotion_id
        WHERE v.id=p_promotion_version AND v.approval='APPROVED' AND v.starts_at<=v_now AND v_now<v.ends_at
          AND v.min_subtotal<=v_total FOR UPDATE;
        IF v_promo IS NULL OR NOT v_promo_enabled OR (v_promo_facility IS NOT NULL AND v_promo_facility<>v_facility)
          OR (v_promo_limit IS NOT NULL AND v_promo_limit <= (
            SELECT COUNT(*) FROM promotion_usages u JOIN bookings b ON b.id=u.booking_id
            WHERE u.promotion_version_id=p_promotion_version AND
            (u.status='USED' OR (u.status='HELD' AND b.status='PENDING_PAYMENT' AND b.expires_at>v_now))
          )) THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Promotion unavailable or no uses left';
        END IF;
        SET v_discount=LEAST(v_total,IF(v_promo_type='FIXED',v_promo_value,ROUND(v_total*v_promo_value/100)));
        IF p_redemption IS NOT NULL THEN
            SELECT r.id INTO v_voucher FROM reward_redemptions r
            JOIN reward_offers o ON o.id=r.reward_offer_id AND o.promotion_id=v_promo
            JOIN loyalty_accounts a ON a.id=r.loyalty_account_id AND a.customer_id=p_customer
            WHERE r.id=p_redemption AND r.status='ISSUED' AND r.expires_at>v_now
              AND EXISTS (SELECT 1 FROM point_transactions t WHERE t.redemption_id=r.id AND t.kind='REDEEM')
            FOR UPDATE OF r;
            IF v_voucher IS NULL THEN
                SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Voucher is invalid for this customer or promotion';
            END IF;
            SELECT b.id INTO v_old_booking FROM promotion_usages u JOIN bookings b ON b.id=u.booking_id
            WHERE u.redemption_id=p_redemption AND u.status='HELD' AND b.status='PENDING_PAYMENT' AND b.expires_at<=v_now;
            IF v_old_booking IS NOT NULL THEN
                UPDATE bookings SET status='EXPIRED' WHERE id=v_old_booking AND status='PENDING_PAYMENT' AND expires_at<=v_now;
            END IF;
        END IF;
    ELSEIF p_redemption IS NOT NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Voucher requires a promotion version';
    END IF;

    INSERT INTO bookings(code,customer_id,court_id,series_id,start_at,end_at,court_fee,discount_amount,amount_due,created_at,expires_at)
    VALUES(p_code,p_customer,p_court,p_series,p_start,p_end,v_total,v_discount,v_total-v_discount,v_now,v_now+INTERVAL 15 MINUTE);
    SET v_booking=LAST_INSERT_ID();
    INSERT INTO booking_price_lines(booking_id,court_price_id,start_at,end_at,hourly_rate,line_amount)
    SELECT v_booking,price_id,start_at,end_at,rate,amount FROM JSON_TABLE(v_quote,'$[*]' COLUMNS(
        price_id BIGINT PATH '$.price', start_at DATETIME(6) PATH '$.start', end_at DATETIME(6) PATH '$.end',
        rate DECIMAL(14,0) PATH '$.rate', amount DECIMAL(14,0) PATH '$.amount')) AS segments;
    IF p_promotion_version IS NOT NULL THEN
        INSERT INTO promotion_usages(booking_id,promotion_version_id,redemption_id,discount_amount)
        VALUES(v_booking,p_promotion_version,p_redemption,v_discount);
    END IF;
    IF v_total=v_discount THEN
        UPDATE bookings SET status='CONFIRMED' WHERE id=v_booking;
    END IF;
    COMMIT;
    SELECT id,code,amount_due,status,expires_at FROM bookings WHERE id=v_booking;
END$$

DROP PROCEDURE IF EXISTS create_payment_request$$
CREATE PROCEDURE create_payment_request(IN p_booking BIGINT, IN p_key VARCHAR(100), IN p_amount DECIMAL(14,0))
SQL SECURITY DEFINER
BEGIN
    DECLARE v_status VARCHAR(24);
    DECLARE v_due DECIMAL(14,0);
    DECLARE v_expiry DATETIME(6);
    DECLARE v_payment BIGINT;
    DECLARE v_existing_booking BIGINT;
    DECLARE v_existing_amount DECIMAL(14,0);
    DECLARE v_court BIGINT;
    DECLARE v_court_lock BIGINT;
    DECLARE v_start_at DATETIME(6);
    DECLARE v_end_at DATETIME(6);
    DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;
    SET TRANSACTION ISOLATION LEVEL READ COMMITTED;
    START TRANSACTION;
    SELECT court_id INTO v_court FROM bookings WHERE id=p_booking;
    SELECT id INTO v_court_lock FROM courts WHERE id=v_court FOR UPDATE;
    SELECT status,amount_due,expires_at,start_at,end_at INTO v_status,v_due,v_expiry,v_start_at,v_end_at
      FROM bookings WHERE id=p_booking FOR UPDATE;
    IF v_status IS NULL OR v_status<>'PENDING_PAYMENT' OR v_expiry<=UTC_TIMESTAMP(6)
       OR NULLIF(TRIM(p_key),'') IS NULL OR p_amount IS NULL OR p_amount<=0 OR p_amount<>v_due
       OR EXISTS (SELECT 1 FROM payments WHERE booking_id=p_booking AND status='SUCCEEDED')
       OR EXISTS (SELECT 1 FROM booking_cancellation_requests WHERE booking_id=p_booking AND status='PENDING')
       OR EXISTS (SELECT 1 FROM court_blocks cb
       WHERE cb.court_id=v_court AND cb.starts_at<v_end_at
         AND v_start_at<LEAST(cb.ends_at,COALESCE(cb.released_at,cb.ends_at))
         AND cb.starts_at<LEAST(cb.ends_at,COALESCE(cb.released_at,cb.ends_at))) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Payment requires an unblocked live hold at its full amount';
    END IF;
    SELECT id,booking_id,amount INTO v_payment,v_existing_booking,v_existing_amount
      FROM payments WHERE idempotency_key=p_key;
    IF v_payment IS NOT NULL AND (v_existing_booking<>p_booking OR v_existing_amount<>p_amount) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Payment key already used for a different request';
    END IF;
    IF v_payment IS NULL THEN
        SELECT id INTO v_payment FROM payments WHERE booking_id=p_booking AND status='PENDING' ORDER BY id LIMIT 1;
        IF v_payment IS NULL THEN
            INSERT INTO payments(booking_id,idempotency_key,amount) VALUES(p_booking,p_key,p_amount);
            SET v_payment=LAST_INSERT_ID();
        ELSEIF NOT EXISTS (SELECT 1 FROM payments WHERE id=v_payment AND amount=p_amount) THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Earlier partial payment needs reconciliation';
        END IF;
    END IF;
    COMMIT;
    SELECT id,booking_id,amount,status,provider_ref,qr_payload FROM payments WHERE id=v_payment;
END$$

DROP PROCEDURE IF EXISTS attach_payment_gateway$$
CREATE PROCEDURE attach_payment_gateway(
    IN p_payment BIGINT, IN p_provider_ref VARCHAR(120), IN p_qr TEXT
)
SQL SECURITY DEFINER
BEGIN
    DECLARE v_court BIGINT;
    DECLARE v_court_lock BIGINT;
    DECLARE v_start_at DATETIME(6);
    DECLARE v_end_at DATETIME(6);
    DECLARE v_started BOOL DEFAULT FALSE;
    DECLARE v_booking BIGINT;
    DECLARE v_booking_status VARCHAR(24);
    DECLARE v_status VARCHAR(24);
    DECLARE v_ref VARCHAR(120);
    DECLARE v_expires DATETIME(6);
    DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN IF v_started THEN ROLLBACK; END IF; RESIGNAL; END;
    SET TRANSACTION ISOLATION LEVEL READ COMMITTED;
    START TRANSACTION;
    SET v_started=TRUE;
    SELECT booking_id INTO v_booking FROM payments WHERE id=p_payment;
    SELECT court_id INTO v_court FROM bookings WHERE id=v_booking;
    SELECT id INTO v_court_lock FROM courts WHERE id=v_court FOR UPDATE;
    SELECT status,expires_at,start_at,end_at INTO v_booking_status,v_expires,v_start_at,v_end_at FROM bookings WHERE id=v_booking FOR UPDATE;
    SELECT status,provider_ref INTO v_status,v_ref FROM payments WHERE id=p_payment FOR UPDATE;
    IF v_booking_status IS NULL OR v_status IS NULL OR NULLIF(TRIM(p_provider_ref),'') IS NULL
        OR NULLIF(TRIM(p_qr),'') IS NULL OR (v_ref IS NOT NULL AND CAST(v_ref AS BINARY)<>CAST(p_provider_ref AS BINARY))
        OR (v_status='PENDING' AND (v_booking_status<>'PENDING_PAYMENT' OR v_expires<=UTC_TIMESTAMP(6)
        OR EXISTS (SELECT 1 FROM booking_cancellation_requests WHERE booking_id=v_booking AND status='PENDING')
        OR EXISTS (SELECT 1 FROM court_blocks cb
       WHERE cb.court_id=v_court AND cb.starts_at<v_end_at
         AND v_start_at<LEAST(cb.ends_at,COALESCE(cb.released_at,cb.ends_at))
         AND cb.starts_at<LEAST(cb.ends_at,COALESCE(cb.released_at,cb.ends_at)))))
        OR (v_status<>'PENDING' AND v_ref IS NULL) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Gateway details do not match a live payment';
    END IF;
    IF v_status='PENDING' THEN
        UPDATE payments SET provider_ref=p_provider_ref,qr_payload=p_qr WHERE id=p_payment;
    END IF;
    COMMIT;
    SELECT id,status,provider_ref,qr_payload FROM payments WHERE id=p_payment;
END$$

DROP PROCEDURE IF EXISTS record_payment_callback$$
CREATE PROCEDURE record_payment_callback(
    IN p_payment BIGINT, IN p_provider_ref VARCHAR(120), IN p_event_key VARCHAR(150),
    IN p_amount DECIMAL(14,0), IN p_success BOOL
)
SQL SECURITY DEFINER
callback: BEGIN
    DECLARE v_court BIGINT;
    DECLARE v_court_lock BIGINT;
    DECLARE v_start_at DATETIME(6);
    DECLARE v_end_at DATETIME(6);
    DECLARE v_started BOOL DEFAULT FALSE;
    DECLARE v_booking BIGINT;
    DECLARE v_status VARCHAR(24);
    DECLARE v_payment_status VARCHAR(24);
    DECLARE v_expected DECIMAL(14,0);
    DECLARE v_due DECIMAL(14,0);
    DECLARE v_paid DECIMAL(14,0);
    DECLARE v_event_payment BIGINT;
    DECLARE v_event_amount DECIMAL(14,0);
    DECLARE v_reference VARCHAR(120);
    DECLARE v_expires DATETIME(6);
    DECLARE v_now DATETIME(6);
    DECLARE v_result VARCHAR(24);
    DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN IF v_started THEN ROLLBACK; END IF; RESIGNAL; END;
    IF p_amount IS NULL OR p_amount<0 OR p_success IS NULL OR p_success NOT IN (0,1)
       OR NULLIF(TRIM(p_provider_ref),'') IS NULL OR NULLIF(TRIM(p_event_key),'') IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Invalid callback input';
    END IF;
    SET TRANSACTION ISOLATION LEVEL READ COMMITTED;
    START TRANSACTION;
    SET v_started=TRUE;
    SELECT booking_id INTO v_booking FROM payments WHERE id=p_payment;
    SELECT court_id INTO v_court FROM bookings WHERE id=v_booking;
    SELECT id INTO v_court_lock FROM courts WHERE id=v_court FOR UPDATE;
    SELECT status,expires_at,amount_due,start_at,end_at INTO v_status,v_expires,v_due,v_start_at,v_end_at FROM bookings WHERE id=v_booking FOR UPDATE;
    IF v_status IS NULL THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Payment or booking does not exist'; END IF;
    SELECT status,provider_ref,amount INTO v_payment_status,v_reference,v_expected FROM payments WHERE id=p_payment FOR UPDATE;
    SET v_now=UTC_TIMESTAMP(6);
    SELECT payment_id,reported_amount INTO v_event_payment,v_event_amount FROM payment_events WHERE event_key=p_event_key;
    IF v_event_payment IS NOT NULL THEN
        IF v_event_payment<>p_payment OR v_event_amount<>p_amount THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Callback event key already used for another payment or amount';
        END IF;
        COMMIT;
        SELECT 'DUPLICATE' AS outcome;
        LEAVE callback;
    END IF;
    IF v_expected<>p_amount OR (v_reference IS NOT NULL AND BINARY v_reference<>BINARY p_provider_ref) THEN
        SET v_result='MISMATCH';
    ELSEIF v_payment_status IN ('SUCCEEDED','LATE_SUCCESS') THEN
        SET v_result='ALREADY_CAPTURED';
    ELSEIF NOT p_success THEN
        UPDATE payments SET status='FAILED',provider_ref=p_provider_ref WHERE id=p_payment;
        SET v_result='FAILED';
    ELSE
        IF v_status='PENDING_PAYMENT' AND v_now>=v_expires THEN
            UPDATE bookings SET status='EXPIRED' WHERE id=v_booking;
            SET v_status='EXPIRED';
        END IF;
        SELECT COALESCE(SUM(amount),0) INTO v_paid FROM payments WHERE booking_id=v_booking AND status='SUCCEEDED';
        IF v_status<>'PENDING_PAYMENT' OR v_payment_status<>'PENDING' OR v_paid+p_amount>v_due
           OR EXISTS (SELECT 1 FROM booking_cancellation_requests WHERE booking_id=v_booking AND status='PENDING')
           OR EXISTS (SELECT 1 FROM court_blocks cb
       WHERE cb.court_id=v_court AND cb.starts_at<v_end_at
         AND v_start_at<LEAST(cb.ends_at,COALESCE(cb.released_at,cb.ends_at))
         AND cb.starts_at<LEAST(cb.ends_at,COALESCE(cb.released_at,cb.ends_at))) THEN
            UPDATE payments SET status='LATE_SUCCESS',provider_ref=p_provider_ref,received_at=v_now WHERE id=p_payment;
            SET v_result='RECONCILE';
        ELSE
            UPDATE payments SET status='SUCCEEDED',provider_ref=p_provider_ref,received_at=v_now WHERE id=p_payment;
            SET v_result='SUCCEEDED';
            IF v_paid+p_amount=v_due THEN UPDATE bookings SET status='CONFIRMED' WHERE id=v_booking; END IF;
        END IF;
    END IF;
    INSERT INTO payment_events(payment_id,event_key,reported_amount,received_at,outcome)
    VALUES(p_payment,p_event_key,p_amount,v_now,v_result);
    COMMIT;
    SELECT v_result AS outcome;
END$$

DROP PROCEDURE IF EXISTS settle_refund_attempt$$
CREATE PROCEDURE settle_refund_attempt(
    IN p_attempt BIGINT, IN p_reference VARCHAR(120), IN p_amount DECIMAL(14,0), IN p_success BOOL
)
SQL SECURITY DEFINER
BEGIN
    DECLARE v_started BOOL DEFAULT FALSE;
    DECLARE v_booking BIGINT;
    DECLARE v_locked BIGINT;
    DECLARE v_payment BIGINT;
    DECLARE v_amount DECIMAL(14,0);
    DECLARE v_status VARCHAR(20);
    DECLARE v_original_ref VARCHAR(120);
    DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN IF v_started THEN ROLLBACK; END IF; RESIGNAL; END;
    SET TRANSACTION ISOLATION LEVEL READ COMMITTED;
    START TRANSACTION;
    SET v_started=TRUE;
    SELECT p.id,p.booking_id INTO v_payment,v_booking FROM refunds r JOIN refund_requests q ON q.id=r.request_id
    JOIN payments p ON p.id=q.payment_id WHERE r.id=p_attempt AND q.status='APPROVED';
    SELECT id INTO v_locked FROM bookings WHERE id=v_booking FOR UPDATE;
    SELECT id INTO v_locked FROM payments WHERE id=v_payment FOR UPDATE;
    SELECT amount,status,provider_ref INTO v_amount,v_status,v_original_ref FROM refunds WHERE id=p_attempt FOR UPDATE;
    IF v_payment IS NULL OR NOT (v_amount <=> p_amount) OR NULLIF(TRIM(p_reference),'') IS NULL
       OR p_success IS NULL OR p_success NOT IN (0,1)
       OR (v_original_ref IS NOT NULL AND BINARY p_reference<>BINARY v_original_ref) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Refund callback does not match an approved attempt';
    END IF;
    IF v_status='PENDING' THEN
        UPDATE refunds SET status=IF(p_success,'SUCCEEDED','FAILED'),provider_ref=p_reference,
            settled_at=IF(p_success,UTC_TIMESTAMP(6),NULL) WHERE id=p_attempt;
        IF p_success THEN
            INSERT INTO notifications(user_id,booking_id,payment_id,kind,channel,title,body,status,sent_at)
            SELECT c.user_id,b.id,p.id,'REFUND_SUCCEEDED','IN_APP','Hoàn tiền thành công',
                   CONCAT('Khoản hoàn ', v_amount, ' VND đã được xác nhận.'),
                   'SENT',UTC_TIMESTAMP(6)
            FROM payments p JOIN bookings b ON b.id=p.booking_id JOIN customers c ON c.id=b.customer_id
            WHERE p.id=v_payment AND c.user_id IS NOT NULL;
        END IF;
        IF p_success AND EXISTS (SELECT 1 FROM payments WHERE id=v_payment AND status='SUCCEEDED')
           AND NOT EXISTS (SELECT 1 FROM point_transactions WHERE booking_id=v_booking AND kind='REVERSAL') THEN
            INSERT INTO point_transactions(loyalty_account_id,booking_id,rule_id,dedup_key,kind,points_delta)
            SELECT loyalty_account_id,booking_id,rule_id,CONCAT('booking-reversal:',booking_id),'REVERSAL',-points_delta
            FROM point_transactions WHERE booking_id=v_booking AND kind='EARN';
        END IF;
    ELSEIF (v_status='SUCCEEDED')<>p_success THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Refund callback conflicts with a settled attempt';
    END IF;
    COMMIT;
    SELECT id,status FROM refunds WHERE id=p_attempt;
END$$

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
       OR (NEW.status = 'COMPLETED' AND OLD.status = 'CHECKED_IN' AND v_now >= OLD.end_at)
    ) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Invalid booking state transition';
    END IF;
END$$

DROP TRIGGER IF EXISTS court_blocks_insert_guard$$
CREATE TRIGGER court_blocks_insert_guard BEFORE INSERT ON court_blocks FOR EACH ROW
BEGIN
    DECLARE v_lock BIGINT;
    DECLARE v_conflict BIGINT;
    DECLARE v_end DATETIME(6);
    SELECT id INTO v_lock FROM courts WHERE id=NEW.court_id FOR UPDATE;
    SET v_end=LEAST(NEW.ends_at,COALESCE(NEW.released_at,NEW.ends_at));
    IF NEW.incident_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM technical_tickets t WHERE t.id=NEW.incident_id AND t.court_id=NEW.court_id AND t.status<>'CLOSED'
    ) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Court incident does not match the block'; END IF;
    IF NEW.incident_id IS NULL AND NEW.starts_at<v_end AND EXISTS (
        SELECT 1 FROM bookings b WHERE b.court_id=NEW.court_id AND b.end_at>UTC_TIMESTAMP(6)
          AND b.start_at<v_end AND NEW.starts_at<b.end_at
          AND (b.status IN ('CONFIRMED','CHECKED_IN')
            OR (b.status='PENDING_PAYMENT' AND b.expires_at>UTC_TIMESTAMP(6)))
    ) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Resolve affected bookings before blocking the court'; END IF;
    SELECT x.id INTO v_conflict FROM court_blocks x WHERE x.court_id=NEW.court_id AND x.starts_at < v_end
      AND NEW.starts_at < LEAST(x.ends_at,COALESCE(x.released_at,x.ends_at))
      AND x.starts_at < LEAST(x.ends_at,COALESCE(x.released_at,x.ends_at)) AND NEW.starts_at<v_end

    LIMIT 1 FOR SHARE;
    IF NEW.incident_id IS NULL AND v_conflict IS NOT NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Court blocks overlap';
    END IF;
END$$

DROP TRIGGER IF EXISTS court_blocks_update_guard$$
CREATE TRIGGER court_blocks_update_guard BEFORE UPDATE ON court_blocks FOR EACH ROW
BEGIN
    DECLARE v_lock BIGINT;
    DECLARE v_conflict BIGINT;
    DECLARE v_end DATETIME(6);
    IF NOT (NEW.court_id <=> OLD.court_id AND NEW.incident_id <=> OLD.incident_id) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Parent scope is immutable';
    END IF;
    SELECT id INTO v_lock FROM courts WHERE id=NEW.court_id FOR UPDATE;
    SET v_end=LEAST(NEW.ends_at,COALESCE(NEW.released_at,NEW.ends_at));
    IF NEW.incident_id IS NULL AND NEW.starts_at<v_end AND EXISTS (
        SELECT 1 FROM bookings b WHERE b.court_id=NEW.court_id AND b.end_at>UTC_TIMESTAMP(6)
          AND b.start_at<v_end AND NEW.starts_at<b.end_at
          AND (b.status IN ('CONFIRMED','CHECKED_IN')
            OR (b.status='PENDING_PAYMENT' AND b.expires_at>UTC_TIMESTAMP(6)))
    ) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Resolve affected bookings before blocking the court'; END IF;
    SELECT x.id INTO v_conflict FROM court_blocks x WHERE x.court_id=NEW.court_id AND x.starts_at < v_end
      AND NEW.starts_at < LEAST(x.ends_at,COALESCE(x.released_at,x.ends_at))
      AND x.starts_at < LEAST(x.ends_at,COALESCE(x.released_at,x.ends_at)) AND NEW.starts_at<v_end
    AND x.id<>OLD.id
    LIMIT 1 FOR SHARE;
    IF NEW.incident_id IS NULL AND v_conflict IS NOT NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Court blocks overlap';
    END IF;
END$$

CREATE PROCEDURE tv2_report_incident(IN p_court BIGINT, IN p_actor BIGINT, IN p_description TEXT)
SQL SECURITY DEFINER
BEGIN
    DECLARE v_facility BIGINT;
    SELECT facility_id INTO v_facility FROM courts WHERE id=p_court;
    IF v_facility IS NULL OR NOT has_effective_role(p_actor,'STAFF',v_facility,UTC_TIMESTAMP(6))
       OR NULLIF(TRIM(p_description),'') IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Incident report requires staff assigned to the facility';
    END IF;
    INSERT INTO technical_tickets(facility_id,court_id,reported_by,priority,description)
    VALUES(v_facility,p_court,p_actor,'HIGH',p_description);
    SELECT LAST_INSERT_ID() AS id;
END$$

CREATE PROCEDURE tv2_change_incident(
    IN p_incident BIGINT, IN p_actor BIGINT, IN p_action VARCHAR(10), IN p_note TEXT, IN p_estimate DATETIME(6)
)
SQL SECURITY DEFINER
BEGIN
    DECLARE v_court BIGINT;
    DECLARE v_facility BIGINT;
    DECLARE v_state VARCHAR(20);
    DECLARE v_manager BOOL;
    DECLARE v_block BIGINT;
    DECLARE v_now DATETIME(6);
    DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;
    SET TRANSACTION ISOLATION LEVEL READ COMMITTED;
    START TRANSACTION;
    SELECT court_id INTO v_court FROM technical_tickets WHERE id=p_incident;
    SELECT facility_id INTO v_facility FROM courts WHERE id=v_court FOR UPDATE;
    SELECT status INTO v_state FROM technical_tickets WHERE id=p_incident FOR UPDATE;
    SET v_now=UTC_TIMESTAMP(6), v_manager=has_effective_role(p_actor,'FACILITY_MANAGER',v_facility,v_now);
    IF v_facility IS NULL OR NULLIF(TRIM(p_note),'') IS NULL OR p_action NOT IN ('BLOCK','REOPEN')
       OR (NOT v_manager AND NOT (p_action='BLOCK' AND has_effective_role(p_actor,'OWNER',NULL,v_now))) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Incident action is outside the assigned authority';
    END IF;
    SELECT id INTO v_block FROM court_blocks WHERE incident_id=p_incident;
    IF p_action='BLOCK' THEN
        IF v_state='CLOSED' OR v_block IS NOT NULL OR (p_estimate IS NOT NULL AND p_estimate<=v_now)
           OR EXISTS (SELECT 1 FROM court_blocks WHERE court_id=v_court AND incident_id IS NOT NULL AND released_at IS NULL) THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Incident already handled or invalid reopening estimate';
        END IF;
        INSERT INTO court_blocks(court_id,created_by,incident_id,starts_at,ends_at,reason,estimated_reopen_at)
        VALUES(v_court,p_actor,p_incident,v_now,'9999-12-30 00:00:00',p_note,p_estimate);
        UPDATE technical_tickets SET status='IN_PROGRESS' WHERE id=p_incident;
    ELSE
        UPDATE court_blocks SET released_at=UTC_TIMESTAMP(6) WHERE id=v_block AND released_at IS NULL;
        IF ROW_COUNT()<>1 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='No active block to release'; END IF;
        UPDATE technical_tickets SET status='CLOSED',resolved_by=p_actor,resolved_at=UTC_TIMESTAMP(6) WHERE id=p_incident;
    END IF;
    INSERT INTO audit_logs(actor_id,facility_id,action,entity_type,entity_key,details)
    VALUES(p_actor,v_facility,IF(p_action='REOPEN','COURT_REOPENED',IF(v_manager,'COURT_BLOCKED','COURT_BLOCKED_FALLBACK')),
           'technical_ticket',CAST(p_incident AS CHAR),JSON_OBJECT('reason',p_note,'estimate',p_estimate));
    COMMIT;
END$$

CREATE PROCEDURE tv2_propose_cancellation(IN p_booking BIGINT, IN p_incident BIGINT, IN p_actor BIGINT, IN p_reason TEXT)
SQL SECURITY DEFINER
BEGIN
    DECLARE v_court BIGINT;
    DECLARE v_facility BIGINT;
    DECLARE v_status VARCHAR(24);
    DECLARE v_start DATETIME(6);
    DECLARE v_end DATETIME(6);
    DECLARE v_expiry DATETIME(6);
    DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;
    SET TRANSACTION ISOLATION LEVEL READ COMMITTED;
    START TRANSACTION;
    SELECT court_id INTO v_court FROM bookings WHERE id=p_booking;
    SELECT facility_id INTO v_facility FROM courts WHERE id=v_court FOR UPDATE;
    SELECT status,start_at,end_at,expires_at INTO v_status,v_start,v_end,v_expiry FROM bookings WHERE id=p_booking FOR UPDATE;
    IF v_status IS NULL OR v_status NOT IN ('PENDING_PAYMENT','CONFIRMED','CHECKED_IN')
       OR (v_status='PENDING_PAYMENT' AND v_expiry<=UTC_TIMESTAMP(6)) OR NULLIF(TRIM(p_reason),'') IS NULL
       OR NOT has_effective_role(p_actor,'FACILITY_MANAGER',v_facility,UTC_TIMESTAMP(6))
       OR NOT EXISTS (SELECT 1 FROM court_blocks cb WHERE cb.incident_id=p_incident AND cb.court_id=v_court
                      AND cb.starts_at<v_end AND v_start<LEAST(cb.ends_at,COALESCE(cb.released_at,cb.ends_at))
                      AND cb.starts_at<LEAST(cb.ends_at,COALESCE(cb.released_at,cb.ends_at)))
       OR EXISTS (SELECT 1 FROM booking_cancellation_requests WHERE booking_id=p_booking AND status IN ('PENDING','APPROVED')) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Booking is not affected or already has a cancellation decision';
    END IF;
    INSERT INTO booking_cancellation_requests(booking_id,incident_id,requested_by,reason)
    VALUES(p_booking,p_incident,p_actor,p_reason);
    COMMIT;
END$$

CREATE PROCEDURE tv2_decide_cancellation(IN p_request BIGINT, IN p_actor BIGINT, IN p_approve BOOL, IN p_reason TEXT)
SQL SECURITY DEFINER
BEGIN
    DECLARE v_booking BIGINT;
    DECLARE v_incident BIGINT;
    DECLARE v_request_state VARCHAR(20);
    DECLARE v_booking_state VARCHAR(24);
    DECLARE v_expiry DATETIME(6);
    DECLARE v_operating_reason TEXT;
    DECLARE v_customer_user BIGINT;
    DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;
    SET TRANSACTION ISOLATION LEVEL READ COMMITTED;
    START TRANSACTION;
    IF p_approve IS NULL OR p_approve NOT IN (0,1) OR NOT has_effective_role(p_actor,'OWNER',NULL,UTC_TIMESTAMP(6))
       OR (NOT p_approve AND NULLIF(TRIM(p_reason),'') IS NULL) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Owner decision and rejection reason are required';
    END IF;
    SELECT booking_id INTO v_booking FROM booking_cancellation_requests WHERE id=p_request;
    SELECT b.status,b.expires_at,c.user_id INTO v_booking_state,v_expiry,v_customer_user
      FROM bookings b JOIN customers c ON c.id=b.customer_id WHERE b.id=v_booking FOR UPDATE OF b;
    SELECT status,incident_id,reason INTO v_request_state,v_incident,v_operating_reason
      FROM booking_cancellation_requests WHERE id=p_request FOR UPDATE;
    IF v_request_state IS NULL OR v_request_state<>'PENDING' THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Cancellation has already been decided or is unavailable';
    END IF;
    IF p_approve AND (v_booking_state NOT IN ('CONFIRMED','CHECKED_IN','PENDING_PAYMENT')
       OR (v_booking_state='PENDING_PAYMENT' AND v_expiry<=UTC_TIMESTAMP(6))) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Booking no longer has an active cancellation case';
    END IF;
    UPDATE booking_cancellation_requests SET status=IF(p_approve,'APPROVED','REJECTED'),
      decided_by=p_actor,decided_at=UTC_TIMESTAMP(6),decision_reason=NULLIF(TRIM(p_reason),'')
      WHERE id=p_request;
    IF p_approve THEN
        UPDATE bookings SET status='CANCELLED',handled_by=p_actor,operations_note=v_operating_reason WHERE id=v_booking;
        UPDATE reward_redemptions r JOIN promotion_usages pu ON pu.redemption_id=r.id
        SET r.status='ISSUED'
        WHERE pu.booking_id=v_booking AND pu.status='USED' AND r.status='USED' AND r.expires_at>UTC_TIMESTAMP(6);
        UPDATE promotion_usages SET status='RELEASED' WHERE booking_id=v_booking AND status='USED';

        -- Captures already subject to a legacy refund require separate reconciliation.
        INSERT INTO refund_requests(payment_id,requested_by,decided_by,amount,reason,evidence_ref,status,decided_at,cancellation_id)
        SELECT p.id,q.requested_by,p_actor,p.amount,v_operating_reason,CONCAT('incident:',v_incident),'APPROVED',UTC_TIMESTAMP(6),p_request
          FROM payments p JOIN booking_cancellation_requests q ON q.id=p_request
          WHERE p.booking_id=v_booking AND p.status='SUCCEEDED' AND p.amount>0
          AND NOT EXISTS (SELECT 1 FROM refund_requests old_q WHERE old_q.payment_id=p.id AND old_q.status<>'REJECTED');
        INSERT INTO refunds(request_id,attempt_key,amount)
        SELECT id,CONCAT('tv2:refund:',id,':0'),amount FROM refund_requests WHERE cancellation_id=p_request;

        IF v_customer_user IS NOT NULL THEN
            INSERT INTO notifications(user_id,booking_id,kind,channel,title,body,status,sent_at)
            VALUES(v_customer_user,v_booking,'BOOKING_CANCELLED','IN_APP','Lịch đặt sân đã hủy',
                   'Chủ hệ thống đã duyệt hủy lịch do sự cố tại sân. Xem chi tiết trong lịch đặt của bạn.',
                   'SENT',UTC_TIMESTAMP(6));
        END IF;
    END IF;
    COMMIT;
END$$

CREATE PROCEDURE tv2_approve_reconciliation(IN p_payment BIGINT, IN p_actor BIGINT, IN p_reason TEXT)
SQL SECURITY DEFINER
BEGIN
    DECLARE v_booking BIGINT;
    DECLARE v_locked BIGINT;
    DECLARE v_payment_state VARCHAR(24);
    DECLARE v_amount DECIMAL(14,0);
    DECLARE v_request BIGINT;
    DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ROLLBACK; RESIGNAL; END;
    SET TRANSACTION ISOLATION LEVEL READ COMMITTED;
    START TRANSACTION;
    IF NOT has_effective_role(p_actor,'OWNER',NULL,UTC_TIMESTAMP(6)) OR NULLIF(TRIM(p_reason),'') IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Owner and reconciliation reason are required';
    END IF;
    SELECT booking_id INTO v_booking FROM payments WHERE id=p_payment;
    SELECT id INTO v_locked FROM bookings WHERE id=v_booking FOR UPDATE;
    SELECT status,amount INTO v_payment_state,v_amount FROM payments WHERE id=p_payment FOR UPDATE;
    IF v_payment_state IS NULL OR v_payment_state<>'LATE_SUCCESS' OR v_amount<=0
       OR EXISTS (SELECT 1 FROM refund_requests WHERE payment_id=p_payment AND status<>'REJECTED') THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Capture is not eligible for new reconciliation';
    END IF;
    INSERT INTO refund_requests(payment_id,requested_by,decided_by,amount,reason,evidence_ref,status,decided_at)
    VALUES(p_payment,p_actor,p_actor,v_amount,p_reason,CONCAT('payment:',p_payment),'APPROVED',UTC_TIMESTAMP(6));
    SET v_request=LAST_INSERT_ID();
    INSERT INTO refunds(request_id,attempt_key,amount) VALUES(v_request,CONCAT('tv2:refund:',v_request,':0'),v_amount);
    COMMIT;
END$$

DELIMITER ;
