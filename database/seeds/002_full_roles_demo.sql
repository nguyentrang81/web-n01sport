-- =============================================================================
-- Dữ liệu thử nghiệm đầy đủ N01SPORT (6 Vai trò, 3 Cơ sở Đà Nẵng, 6 Sân, Giá, F&B)
-- Có thể chạy lại nhiều lần (Idempotent) trên MySQL Workbench hoặc CLI.
-- Mật khẩu chung của tất cả 6 tài khoản mẫu bên dưới là: Password123!
-- =============================================================================
USE n01sport_dev;

DROP PROCEDURE IF EXISTS n01sport_seed_full_roles_v1;

DELIMITER $$
CREATE PROCEDURE n01sport_seed_full_roles_v1()
SQL SECURITY INVOKER
BEGIN
    DECLARE v_pw_hash VARCHAR(255) DEFAULT 'scrypt$6090ad84f0f202bca48627dbc7abc2b5$00c0390f040eb1f4ed3b40573d676f06ace9882b40360d84e5ba8ee1efaf8051b924b53ea521cc07775089928333ee33672296cb5c4e6c86abce6b19d137a224';

    DECLARE v_role_admin BIGINT;
    DECLARE v_role_owner BIGINT;
    DECLARE v_role_manager BIGINT;
    DECLARE v_role_staff BIGINT;
    DECLARE v_role_coach BIGINT;
    DECLARE v_role_customer BIGINT;

    DECLARE v_admin_uid BIGINT;
    DECLARE v_owner_uid BIGINT;
    DECLARE v_manager_uid BIGINT;
    DECLARE v_staff_uid BIGINT;
    DECLARE v_coach_uid BIGINT;
    DECLARE v_customer_uid BIGINT;

    DECLARE v_fac_hc BIGINT;
    DECLARE v_fac_tk BIGINT;
    DECLARE v_fac_st BIGINT;

    DECLARE v_mgr_emp_id BIGINT;
    DECLARE v_stf_emp_id BIGINT;
    DECLARE v_mgr_assign_id BIGINT;
    DECLARE v_stf_assign_id BIGINT;

    DECLARE v_cust_profile_id BIGINT;
    DECLARE v_coach_cust_id BIGINT;
    DECLARE v_coach_profile_id BIGINT;

    DECLARE v_std_tier_id BIGINT;
    DECLARE v_vip_tier_id BIGINT;

    DECLARE v_sp_badminton BIGINT;
    DECLARE v_sp_pickleball BIGINT;
    DECLARE v_sp_football BIGINT;
    DECLARE v_sp_tennis BIGINT;

    DECLARE v_am_parking BIGINT;
    DECLARE v_am_wifi BIGINT;
    DECLARE v_am_light BIGINT;
    DECLARE v_am_locker BIGINT;
    DECLARE v_am_canteen BIGINT;

    DECLARE v_court_id BIGINT;
    DECLARE v_day INT;
    DECLARE v_prod_id BIGINT;
    DECLARE v_promo_id BIGINT;

    DECLARE v_locked INT DEFAULT 0;
    DECLARE v_started BOOL DEFAULT FALSE;
    DECLARE v_lock_name VARCHAR(64);

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        IF v_started THEN ROLLBACK; END IF;
        IF v_locked = 1 THEN DO RELEASE_LOCK(v_lock_name); END IF;
        RESIGNAL;
    END;

    SET v_lock_name = CONCAT(DATABASE(), ':seed-full-roles-v1');
    SELECT GET_LOCK(v_lock_name, 10) INTO v_locked;
    IF COALESCE(v_locked, 0) <> 1 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Another full role seed is running; retry later';
    END IF;

    START TRANSACTION;
    SET v_started = TRUE;

    -- 1. Lấy ID của 6 vai trò chuẩn
    SELECT MAX(id) INTO v_role_admin FROM roles WHERE code = 'SYSTEM_ADMIN';
    SELECT MAX(id) INTO v_role_owner FROM roles WHERE code = 'OWNER';
    SELECT MAX(id) INTO v_role_manager FROM roles WHERE code = 'FACILITY_MANAGER';
    SELECT MAX(id) INTO v_role_staff FROM roles WHERE code = 'STAFF';
    SELECT MAX(id) INTO v_role_coach FROM roles WHERE code = 'COACH';
    SELECT MAX(id) INTO v_role_customer FROM roles WHERE code = 'CUSTOMER';

    IF v_role_admin IS NULL OR v_role_owner IS NULL OR v_role_customer IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Install default roles (migration 15) before running this seed';
    END IF;

    -- 2. Tạo / Cập nhật 6 tài khoản ví dụ (mỗi Role 1 tài khoản, mật khẩu: Password123!)
    INSERT INTO users (email, phone, full_name, password_hash, status)
    VALUES ('admin@n01sport.vn', '0905000001', 'Nguyễn Quản Trị (System Admin)', v_pw_hash, 'ACTIVE')
    ON DUPLICATE KEY UPDATE phone = VALUES(phone), full_name = VALUES(full_name), password_hash = VALUES(password_hash), status = 'ACTIVE';
    SELECT id INTO v_admin_uid FROM users WHERE email = 'admin@n01sport.vn' LIMIT 1;

    INSERT INTO users (email, phone, full_name, password_hash, status)
    VALUES ('owner@n01sport.vn', '0905000002', 'Trần Hoàng Chủ Cơ Sở (Owner)', v_pw_hash, 'ACTIVE')
    ON DUPLICATE KEY UPDATE phone = VALUES(phone), full_name = VALUES(full_name), password_hash = VALUES(password_hash), status = 'ACTIVE';
    SELECT id INTO v_owner_uid FROM users WHERE email = 'owner@n01sport.vn' LIMIT 1;

    INSERT INTO users (email, phone, full_name, password_hash, status)
    VALUES ('manager@n01sport.vn', '0905000003', 'Lê Minh Quản Lý (Hải Châu)', v_pw_hash, 'ACTIVE')
    ON DUPLICATE KEY UPDATE phone = VALUES(phone), full_name = VALUES(full_name), password_hash = VALUES(password_hash), status = 'ACTIVE';
    SELECT id INTO v_manager_uid FROM users WHERE email = 'manager@n01sport.vn' LIMIT 1;

    INSERT INTO users (email, phone, full_name, password_hash, status)
    VALUES ('staff@n01sport.vn', '0905000004', 'Phạm Thu Lễ Tân (Staff)', v_pw_hash, 'ACTIVE')
    ON DUPLICATE KEY UPDATE phone = VALUES(phone), full_name = VALUES(full_name), password_hash = VALUES(password_hash), status = 'ACTIVE';
    SELECT id INTO v_staff_uid FROM users WHERE email = 'staff@n01sport.vn' LIMIT 1;

    INSERT INTO users (email, phone, full_name, password_hash, status)
    VALUES ('coach@n01sport.vn', '0905000005', 'Võ Đức Huấn Luyện Viên (Coach)', v_pw_hash, 'ACTIVE')
    ON DUPLICATE KEY UPDATE phone = VALUES(phone), full_name = VALUES(full_name), password_hash = VALUES(password_hash), status = 'ACTIVE';
    SELECT id INTO v_coach_uid FROM users WHERE email = 'coach@n01sport.vn' LIMIT 1;

    INSERT INTO users (email, phone, full_name, password_hash, status)
    VALUES ('customer@n01sport.vn', '0905000006', 'Đặng Quang Khách Hàng', v_pw_hash, 'ACTIVE')
    ON DUPLICATE KEY UPDATE phone = VALUES(phone), full_name = VALUES(full_name), password_hash = VALUES(password_hash), status = 'ACTIVE';
    SELECT id INTO v_customer_uid FROM users WHERE email = 'customer@n01sport.vn' LIMIT 1;

    -- Cấp quyền toàn cục SYSTEM_ADMIN & OWNER
    IF NOT EXISTS (SELECT 1 FROM user_role_grants WHERE user_id = v_admin_uid AND role_id = v_role_admin AND revoked_at IS NULL) THEN
        INSERT INTO user_role_grants (user_id, role_id, granted_by, granted_at, reason)
        VALUES (v_admin_uid, v_role_admin, v_admin_uid, DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 15 DAY), 'Khởi tạo Quản trị viên hệ thống');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM user_role_grants WHERE user_id = v_owner_uid AND role_id = v_role_owner AND revoked_at IS NULL) THEN
        INSERT INTO user_role_grants (user_id, role_id, granted_by, granted_at, reason)
        VALUES (v_owner_uid, v_role_owner, v_admin_uid, DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 15 DAY), 'Cấp quyền Chủ hệ thống N01SPORT');
    END IF;

    -- 3. Tạo 3 Cơ sở thể thao tại trung tâm TP. Đà Nẵng (Hải Châu, Thanh Khê, Sơn Trà)
    INSERT INTO facilities (created_by, code, name, address, district_label, ward_name, latitude, longitude, contact_phone, status)
    VALUES (v_owner_uid, 'DN_HAICHAU', 'Cụm sân Thể thao N01 Hải Châu', '128 Đường 2 Tháng 9, Quận Hải Châu, TP. Đà Nẵng', 'Hải Châu', 'Phường Hòa Cường Bắc', 16.047200, 108.221500, '02363888111', 'ACTIVE')
    ON DUPLICATE KEY UPDATE name = VALUES(name), address = VALUES(address), district_label = VALUES(district_label), ward_name = VALUES(ward_name), status = 'ACTIVE';
    UPDATE facilities SET area_code='HOA_CUONG' WHERE code='DN_HAICHAU';
    SELECT id INTO v_fac_hc FROM facilities WHERE code = 'DN_HAICHAU' LIMIT 1;

    INSERT INTO facilities (created_by, code, name, address, district_label, ward_name, latitude, longitude, contact_phone, status)
    VALUES (v_owner_uid, 'DN_THANHKHE', 'Tổ hợp Thể thao N01 Thanh Khê', '45 Điện Biên Phủ, Quận Thanh Khê, TP. Đà Nẵng', 'Thanh Khê', 'Phường Chính Gián', 16.065800, 108.194200, '02363888222', 'ACTIVE')
    ON DUPLICATE KEY UPDATE name = VALUES(name), address = VALUES(address), district_label = VALUES(district_label), ward_name = VALUES(ward_name), status = 'ACTIVE';
    UPDATE facilities SET area_code='THANH_KHE' WHERE code='DN_THANHKHE';
    SELECT id INTO v_fac_tk FROM facilities WHERE code = 'DN_THANHKHE' LIMIT 1;

    INSERT INTO facilities (created_by, code, name, address, district_label, ward_name, latitude, longitude, contact_phone, status)
    VALUES (v_owner_uid, 'DN_SONTRA', 'Trung tâm Thể thao N01 Sơn Trà Beach', '86 Phạm Văn Đồng, Quận Sơn Trà, TP. Đà Nẵng', 'Sơn Trà', 'Phường An Hải Bắc', 16.071500, 108.234800, '02363888333', 'ACTIVE')
    ON DUPLICATE KEY UPDATE name = VALUES(name), address = VALUES(address), district_label = VALUES(district_label), ward_name = VALUES(ward_name), status = 'ACTIVE';
    UPDATE facilities SET area_code='AN_HAI' WHERE code='DN_SONTRA';
    SELECT id INTO v_fac_st FROM facilities WHERE code = 'DN_SONTRA' LIMIT 1;

    -- 4. Hồ sơ nhân sự & Phân công cho FACILITY_MANAGER và STAFF
    INSERT INTO employees (user_id, employee_code, full_name, phone, status)
    VALUES (v_manager_uid, 'NV_MGR_001', 'Lê Minh Quản Lý (Hải Châu)', '0905000003', 'ACTIVE')
    ON DUPLICATE KEY UPDATE full_name = VALUES(full_name), phone = VALUES(phone), status = 'ACTIVE';
    SELECT id INTO v_mgr_emp_id FROM employees WHERE user_id = v_manager_uid LIMIT 1;

    INSERT INTO employees (user_id, employee_code, full_name, phone, status)
    VALUES (v_staff_uid, 'NV_STF_001', 'Phạm Thu Lễ Tân (Staff)', '0905000004', 'ACTIVE')
    ON DUPLICATE KEY UPDATE full_name = VALUES(full_name), phone = VALUES(phone), status = 'ACTIVE';
    SELECT id INTO v_stf_emp_id FROM employees WHERE user_id = v_staff_uid LIMIT 1;

    SELECT MAX(id) INTO v_mgr_assign_id FROM facility_manager_assignments WHERE facility_id = v_fac_hc AND ends_at IS NULL;
    IF v_mgr_assign_id IS NULL THEN
        INSERT INTO facility_manager_assignments (facility_id, employee_id, appointed_by, decision_ref, starts_at)
        VALUES (v_fac_hc, v_mgr_emp_id, v_owner_uid, 'QD-BN-2026-01', DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 30 DAY));
        SET v_mgr_assign_id = LAST_INSERT_ID();
    END IF;

    IF NOT EXISTS (SELECT 1 FROM user_role_grants WHERE user_id = v_manager_uid AND role_id = v_role_manager AND facility_id = v_fac_hc AND revoked_at IS NULL) THEN
        INSERT INTO user_role_grants (user_id, role_id, facility_id, manager_assignment_id, granted_by, granted_at, reason)
        VALUES (v_manager_uid, v_role_manager, v_fac_hc, v_mgr_assign_id, v_admin_uid, DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 15 DAY), 'Bổ nhiệm Quản lý cơ sở Hải Châu theo QĐ QD-BN-2026-01');
    END IF;

    SELECT MAX(id) INTO v_stf_assign_id FROM facility_staff_assignments WHERE facility_id = v_fac_hc AND employee_id = v_stf_emp_id AND position_code = 'RECEPTIONIST' AND ends_at IS NULL;
    IF v_stf_assign_id IS NULL THEN
        INSERT INTO facility_staff_assignments (facility_id, employee_id, assigned_by, position_code, starts_at)
        VALUES (v_fac_hc, v_stf_emp_id, v_manager_uid, 'RECEPTIONIST', DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 30 DAY));
        SET v_stf_assign_id = LAST_INSERT_ID();
    END IF;

    IF NOT EXISTS (SELECT 1 FROM user_role_grants WHERE user_id = v_staff_uid AND role_id = v_role_staff AND facility_id = v_fac_hc AND revoked_at IS NULL) THEN
        INSERT INTO user_role_grants (user_id, role_id, facility_id, staff_assignment_id, granted_by, granted_at, reason)
        VALUES (v_staff_uid, v_role_staff, v_fac_hc, v_stf_assign_id, v_admin_uid, DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 15 DAY), 'Phân công Lễ tân tại cơ sở Hải Châu');
    END IF;

    -- 5. Hồ sơ Khách hàng, Huấn luyện viên & Hạng thành viên VIP
    INSERT INTO customers (user_id, home_facility_id, full_name, phone)
    VALUES (v_customer_uid, v_fac_hc, 'Đặng Quang Khách Hàng', '0905000006')
    ON DUPLICATE KEY UPDATE home_facility_id = VALUES(home_facility_id), full_name = VALUES(full_name), phone = VALUES(phone);
    SELECT id INTO v_cust_profile_id FROM customers WHERE user_id = v_customer_uid LIMIT 1;

    IF NOT EXISTS (SELECT 1 FROM user_role_grants WHERE user_id = v_customer_uid AND role_id = v_role_customer AND revoked_at IS NULL) THEN
        INSERT INTO user_role_grants (user_id, role_id, granted_by, granted_at, reason)
        VALUES (v_customer_uid, v_role_customer, v_admin_uid, DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 15 DAY), 'Khách hàng thành viên hệ thống');
    END IF;

    INSERT INTO customers (user_id, home_facility_id, full_name, phone)
    VALUES (v_coach_uid, v_fac_hc, 'Võ Đức Huấn Luyện Viên (Coach)', '0905000005')
    ON DUPLICATE KEY UPDATE home_facility_id = VALUES(home_facility_id), full_name = VALUES(full_name), phone = VALUES(phone);
    SELECT id INTO v_coach_cust_id FROM customers WHERE user_id = v_coach_uid LIMIT 1;

    IF NOT EXISTS (SELECT 1 FROM user_role_grants WHERE user_id = v_coach_uid AND role_id = v_role_customer AND revoked_at IS NULL) THEN
        INSERT INTO user_role_grants (user_id, role_id, granted_by, granted_at, reason)
        VALUES (v_coach_uid, v_role_customer, v_admin_uid, DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 15 DAY), 'Hồ sơ khách hàng của HLV');
    END IF;

    SELECT MAX(id) INTO v_coach_profile_id FROM coach_profiles WHERE customer_id = v_coach_cust_id AND facility_id = v_fac_hc;
    IF v_coach_profile_id IS NULL THEN
        INSERT INTO coach_profiles (customer_id, facility_id, reviewed_by, evidence_ref, status, submitted_at, reviewed_at, valid_until, review_note)
        VALUES (v_coach_cust_id, v_fac_hc, v_owner_uid, 'CERT-BWF-LEVEL2-2026.pdf', 'APPROVED',
                DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 25 DAY),
                DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 20 DAY),
                DATE_ADD(UTC_TIMESTAMP(6), INTERVAL 365 DAY),
                'Chứng chỉ HLV Cầu lông Liên đoàn hợp lệ');
        SET v_coach_profile_id = LAST_INSERT_ID();
    END IF;

    IF NOT EXISTS (SELECT 1 FROM user_role_grants WHERE user_id = v_coach_uid AND role_id = v_role_coach AND facility_id = v_fac_hc AND revoked_at IS NULL) THEN
        INSERT INTO user_role_grants (user_id, role_id, facility_id, coach_profile_id, granted_by, granted_at, reason)
        VALUES (v_coach_uid, v_role_coach, v_fac_hc, v_coach_profile_id, v_admin_uid, DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 15 DAY), 'Phê duyệt hồ sơ Huấn luyện viên tại cơ sở Hải Châu');
    END IF;

    INSERT INTO loyalty_tiers (code, name, min_points)
    VALUES ('VIP', 'Thành viên VIP', 500)
    ON DUPLICATE KEY UPDATE name = VALUES(name), min_points = VALUES(min_points);

    SELECT id INTO v_std_tier_id FROM loyalty_tiers WHERE code = 'STANDARD' LIMIT 1;
    SELECT id INTO v_vip_tier_id FROM loyalty_tiers WHERE code = 'VIP' LIMIT 1;

    INSERT INTO loyalty_accounts (customer_id, tier_id, balance)
    VALUES (v_cust_profile_id, v_vip_tier_id, 650)
    ON DUPLICATE KEY UPDATE tier_id = VALUES(tier_id), balance = VALUES(balance);

    INSERT INTO loyalty_accounts (customer_id, tier_id, balance)
    VALUES (v_coach_cust_id, v_std_tier_id, 220)
    ON DUPLICATE KEY UPDATE tier_id = VALUES(tier_id), balance = VALUES(balance);

    -- 6. Bộ môn, Tiện ích & 6 Sân tiêu chuẩn kèm lịch hoạt động và giá đã duyệt
    INSERT IGNORE INTO sport_types (name) VALUES ('Cầu lông'), ('Pickleball'), ('Bóng đá mini 5 người'), ('Tennis');
    SELECT id INTO v_sp_badminton FROM sport_types WHERE name = 'Cầu lông' LIMIT 1;
    SELECT id INTO v_sp_pickleball FROM sport_types WHERE name = 'Pickleball' LIMIT 1;
    SELECT id INTO v_sp_football FROM sport_types WHERE name = 'Bóng đá mini 5 người' LIMIT 1;
    SELECT id INTO v_sp_tennis FROM sport_types WHERE name = 'Tennis' LIMIT 1;

    INSERT IGNORE INTO amenities (name) VALUES
        ('Bãi đỗ ô tô & xe máy miễn phí'),
        ('Wi-Fi tốc độ cao'),
        ('Hệ thống đèn LED chống chói'),
        ('Phòng thay đồ & tắm nước nóng'),
        ('Quầy nước giải khát & phụ kiện');

    SELECT id INTO v_am_parking FROM amenities WHERE name = 'Bãi đỗ ô tô & xe máy miễn phí' LIMIT 1;
    SELECT id INTO v_am_wifi FROM amenities WHERE name = 'Wi-Fi tốc độ cao' LIMIT 1;
    SELECT id INTO v_am_light FROM amenities WHERE name = 'Hệ thống đèn LED chống chói' LIMIT 1;
    SELECT id INTO v_am_locker FROM amenities WHERE name = 'Phòng thay đồ & tắm nước nóng' LIMIT 1;
    SELECT id INTO v_am_canteen FROM amenities WHERE name = 'Quầy nước giải khát & phụ kiện' LIMIT 1;

    INSERT INTO courts (facility_id, sport_type_id, code, name, description, status) VALUES
        (v_fac_hc, v_sp_badminton, 'HC_CL_01', 'Sân Cầu lông Thảm Yonex 01', 'Sân thảm Yonex tiêu chuẩn thi đấu, trần cao 11m, đèn LED chống lóa.', 'ACTIVE'),
        (v_fac_hc, v_sp_badminton, 'HC_CL_02', 'Sân Cầu lông Thảm Yonex 02', 'Sân thảm Yonex tiêu chuẩn thi đấu, thoáng mát, có khán đài mini.', 'ACTIVE'),
        (v_fac_hc, v_sp_badminton, 'HC_CL_03', 'Sân Cầu lông Thảm Yonex 03', 'Sân thảm Yonex tiêu chuẩn thi đấu, ánh sáng đồng đều, mặt thảm chống trượt.', 'ACTIVE'),
        (v_fac_hc, v_sp_badminton, 'HC_CL_04', 'Sân Cầu lông Thảm Yonex 04', 'Sân thảm Yonex tiêu chuẩn thi đấu, khu vực ghế ngồi rộng rãi.', 'ACTIVE'),
        (v_fac_hc, v_sp_pickleball, 'HC_PK_01', 'Sân Pickleball Indoor 01', 'Sân Pickleball trong nhà có mái che, mặt sân Acrylic 7 lớp êm chân.', 'ACTIVE'),
        (v_fac_hc, v_sp_pickleball, 'HC_PK_02', 'Sân Pickleball Indoor 02', 'Sân Pickleball trong nhà có mái che, lưới chuẩn USAPA, thoáng mát.', 'ACTIVE'),
        (v_fac_hc, v_sp_pickleball, 'HC_PK_03', 'Sân Pickleball Indoor 03', 'Sân Pickleball trong nhà có mái che, đèn LED chống chói tiêu chuẩn.', 'ACTIVE'),
        (v_fac_tk, v_sp_pickleball, 'TK_PK_01', 'Sân Pickleball Thanh Khê Center 01', 'Sân Pickleball chuẩn quốc tế, khu vực nghỉ có quạt điều hòa.', 'ACTIVE'),
        (v_fac_tk, v_sp_pickleball, 'TK_PK_02', 'Sân Pickleball Thanh Khê Center 02', 'Sân Pickleball chuẩn quốc tế, mặt sân Acrylic êm ái.', 'ACTIVE'),
        (v_fac_tk, v_sp_pickleball, 'TK_PK_03', 'Sân Pickleball Thanh Khê Center 03', 'Sân Pickleball chuẩn quốc tế, không gian rộng thoáng.', 'ACTIVE'),
        (v_fac_tk, v_sp_pickleball, 'TK_PK_04', 'Sân Pickleball Thanh Khê Center 04', 'Sân Pickleball chuẩn quốc tế, gần khu vực căn tin tiện lợi.', 'ACTIVE'),
        (v_fac_tk, v_sp_football, 'TK_BD_01', 'Sân Bóng đá cỏ nhân tạo 5v5 A1', 'Cỏ nhân tạo FIFA Quality mới thay, hệ thống thoát nước nhanh.', 'ACTIVE'),
        (v_fac_tk, v_sp_football, 'TK_BD_02', 'Sân Bóng đá cỏ nhân tạo 5v5 A2', 'Cỏ nhân tạo FIFA Quality, lưới chắn cao, đèn pha LED chuẩn ban đêm.', 'ACTIVE'),
        (v_fac_tk, v_sp_football, 'TK_BD_03', 'Sân Bóng đá cỏ nhân tạo 5v5 A3', 'Cỏ nhân tạo FIFA Quality, có khu vực khán đài & nghỉ giữa hiệp.', 'ACTIVE'),
        (v_fac_st, v_sp_tennis, 'ST_TN_01', 'Sân Tennis Sơn Trà Ocean View 01', 'Sân Tennis mặt cứng chuẩn ATP, không gian thoáng đãng gần biển Phạm Văn Đồng.', 'ACTIVE'),
        (v_fac_st, v_sp_tennis, 'ST_TN_02', 'Sân Tennis Sơn Trà Ocean View 02', 'Sân Tennis mặt cứng chuẩn ATP, gió biển mát mẻ, đèn chiếu sáng chuẩn.', 'ACTIVE'),
        (v_fac_st, v_sp_tennis, 'ST_TN_03', 'Sân Tennis Sơn Trà Ocean View 03', 'Sân Tennis mặt cứng chuẩn ATP, có khu vực ghế nghỉ có mái che.', 'ACTIVE')
    ON DUPLICATE KEY UPDATE name = VALUES(name), description = VALUES(description), status = 'ACTIVE';

    -- Gán giờ mở cửa (04:00 - 22:00) và bảng giá đã duyệt (90.000đ sáng/chiều, 130.000đ tối) cho tất cả các sân trên
    BEGIN
        DECLARE done INT DEFAULT FALSE;
        DECLARE cur_court BIGINT;
        DECLARE court_cursor CURSOR FOR
            SELECT id FROM courts WHERE code IN (
                'HC_CL_01', 'HC_CL_02', 'HC_CL_03', 'HC_CL_04',
                'HC_PK_01', 'HC_PK_02', 'HC_PK_03',
                'TK_PK_01', 'TK_PK_02', 'TK_PK_03', 'TK_PK_04',
                'TK_BD_01', 'TK_BD_02', 'TK_BD_03',
                'ST_TN_01', 'ST_TN_02', 'ST_TN_03'
            );
        DECLARE CONTINUE HANDLER FOR NOT FOUND SET done = TRUE;

        OPEN court_cursor;
        read_loop: LOOP
            FETCH court_cursor INTO cur_court;
            IF done THEN LEAVE read_loop; END IF;

            INSERT IGNORE INTO court_amenities (court_id, amenity_id) VALUES
                (cur_court, v_am_parking),
                (cur_court, v_am_wifi),
                (cur_court, v_am_light),
                (cur_court, v_am_locker),
                (cur_court, v_am_canteen);

            SET v_day = 1;
            WHILE v_day <= 7 DO
                IF NOT EXISTS (SELECT 1 FROM court_hours WHERE court_id = cur_court AND weekday = v_day) THEN
                    INSERT INTO court_hours (court_id, weekday, opens_at, closes_at, valid_from)
                    VALUES (cur_court, v_day, '04:00:00', '22:00:00', '2026-01-01');
                END IF;

                IF NOT EXISTS (SELECT 1 FROM court_prices WHERE court_id = cur_court AND weekday = v_day AND approval = 'APPROVED') THEN
                    INSERT INTO court_prices (court_id, proposed_by, decided_by, weekday, starts_time, ends_time, hourly_rate, valid_from, approval, decided_at, decision_note)
                    VALUES
                        (cur_court, v_owner_uid, v_owner_uid, v_day, '04:00:00', '17:00:00', 90000, '2026-01-01', 'APPROVED', UTC_TIMESTAMP(6), 'Giá khung giờ thường'),
                        (cur_court, v_owner_uid, v_owner_uid, v_day, '17:00:00', '22:00:00', 130000, '2026-01-01', 'APPROVED', UTC_TIMESTAMP(6), 'Giá khung giờ cao điểm tối');
                END IF;
                SET v_day = v_day + 1;
            END WHILE;
        END LOOP;
        CLOSE court_cursor;
    END;

    -- 7. Chương trình khuyến mãi DANANG20
    SELECT MAX(id) INTO v_promo_id FROM promotions WHERE code = 'DANANG20';
    IF v_promo_id IS NULL THEN
        INSERT INTO promotions (facility_id, code, is_enabled) VALUES (NULL, 'DANANG20', TRUE);
        SET v_promo_id = LAST_INSERT_ID();
        INSERT INTO promotion_versions (promotion_id, proposed_by, decided_by, name, discount_type, discount_value, min_subtotal, usage_limit, starts_at, ends_at, approval, decided_at, decision_note)
        VALUES (v_promo_id, v_owner_uid, v_owner_uid, 'Ưu đãi 20% đặt sân khu vực Đà Nẵng', 'PERCENT', 20.00, 100000, 200,
                DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 15 DAY),
                DATE_ADD(UTC_TIMESTAMP(6), INTERVAL 90 DAY),
                'APPROVED', UTC_TIMESTAMP(6), 'Phê duyệt chương trình khuyến mãi toàn hệ thống');
    END IF;

    SELECT MAX(id) INTO v_promo_id FROM promotions WHERE code = 'TV2FREE100';
    IF v_promo_id IS NULL THEN
        INSERT INTO promotions (facility_id, code, is_enabled) VALUES (NULL, 'TV2FREE100', TRUE);
        SET v_promo_id = LAST_INSERT_ID();
        INSERT INTO promotion_versions (promotion_id, proposed_by, decided_by, name, discount_type, discount_value, min_subtotal, starts_at, ends_at, approval, decided_at, decision_note)
        VALUES (v_promo_id, v_owner_uid, v_owner_uid, 'Kiểm thử đặt sân 0 đồng', 'PERCENT', 100.00, 0,
                DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 1 DAY), DATE_ADD(UTC_TIMESTAMP(6), INTERVAL 90 DAY),
                'APPROVED', UTC_TIMESTAMP(6), 'Mã thử của dữ liệu mẫu TV2');
    END IF;

    -- 8. Danh mục sản phẩm F&B & phụ trợ bán tại quầy (TV3)
    INSERT IGNORE INTO products (sku, name, is_active) VALUES
        ('AQUA_500', 'Nước suối Aquafina 500ml', TRUE),
        ('REVIVE_500', 'Nước bù khoáng Revive 500ml', TRUE),
        ('SHUTTLE_YN', 'Ống cầu lông Yonex AS-30 (12 trái)', TRUE),
        ('GRIP_YN', 'Quấn cán vợt Yonex chính hãng', TRUE);

    INSERT IGNORE INTO facility_inventory (facility_id, product_id, on_hand, unit_price)
    SELECT f.id, p.id,
           CASE p.sku
               WHEN 'AQUA_500' THEN 60
               WHEN 'REVIVE_500' THEN 45
               WHEN 'SHUTTLE_YN' THEN 20
               ELSE 35
           END,
           CASE p.sku
               WHEN 'AQUA_500' THEN 10000
               WHEN 'REVIVE_500' THEN 15000
               WHEN 'SHUTTLE_YN' THEN 320000
               ELSE 25000
           END
    FROM facilities f
    CROSS JOIN products p
    WHERE f.code IN ('DN_HAICHAU', 'DN_THANHKHE', 'DN_SONTRA')
      AND p.sku IN ('AQUA_500', 'REVIVE_500', 'SHUTTLE_YN', 'GRIP_YONEX', 'GRIP_YN');

    COMMIT;
    SET v_started = FALSE;
    DO RELEASE_LOCK(v_lock_name);
    SET v_locked = 0;

    SELECT u.id AS user_id, u.email, u.phone, u.full_name, r.code AS role_code, f.code AS facility_code,
           'Password123!' AS default_password,
           has_effective_role(u.id, r.code, g.facility_id, UTC_TIMESTAMP(6)) AS is_effective
    FROM user_role_grants g
    JOIN users u ON u.id = g.user_id
    JOIN roles r ON r.id = g.role_id
    LEFT JOIN facilities f ON f.id = g.facility_id
    WHERE u.email LIKE '%@n01sport.vn' AND g.revoked_at IS NULL
    ORDER BY u.id, r.code;
END$$
DELIMITER ;

CALL n01sport_seed_full_roles_v1();
DROP PROCEDURE n01sport_seed_full_roles_v1;
