-- 16 Danh mục phường phục vụ tìm sân và quản lý cơ sở
USE n01sport_dev;

CREATE TABLE facility_areas (
    code VARCHAR(32) COLLATE utf8mb4_0900_bin PRIMARY KEY,
    name VARCHAR(100) NOT NULL UNIQUE
) ENGINE=InnoDB;

INSERT INTO facility_areas(code, name) VALUES
    ('HAI_CHAU', 'Hải Châu'), ('HOA_CUONG', 'Hòa Cường'), ('THANH_KHE', 'Thanh Khê'),
    ('AN_KHE', 'An Khê'), ('AN_HAI', 'An Hải'), ('SON_TRA', 'Sơn Trà'),
    ('NGU_HANH_SON', 'Ngũ Hành Sơn'), ('CAM_LE', 'Cẩm Lệ'), ('HOA_XUAN', 'Hòa Xuân'),
    ('HOA_KHANH', 'Hòa Khánh'), ('LIEN_CHIEU', 'Liên Chiểu'), ('HAI_VAN', 'Hải Vân');

ALTER TABLE facilities
    ADD COLUMN area_code VARCHAR(32) COLLATE utf8mb4_0900_bin NULL AFTER ward_name,
    ADD CONSTRAINT fk_facilities_area_code FOREIGN KEY (area_code) REFERENCES facility_areas(code);

-- Cơ sở ngoài dữ liệu mẫu cần được Chủ hệ thống xác nhận mã phường.
UPDATE facilities
SET area_code=CASE code
    WHEN 'DN_HAICHAU' THEN 'HOA_CUONG'
    WHEN 'DN_THANHKHE' THEN 'THANH_KHE'
    WHEN 'DN_SONTRA' THEN 'AN_HAI'
    WHEN 'DEMO_DN' THEN 'HAI_CHAU'
END
WHERE code IN ('DN_HAICHAU','DN_THANHKHE','DN_SONTRA','DEMO_DN');
