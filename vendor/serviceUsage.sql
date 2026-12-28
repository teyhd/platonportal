CREATE TABLE IF NOT EXISTS portal_service_usage (
    role_id TINYINT UNSIGNED NOT NULL,
    card_id INT NOT NULL,
    day_slot TINYINT UNSIGNED NOT NULL,
    day_number INT NOT NULL,
    click_count BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (role_id, card_id, day_slot),
    KEY portal_service_usage_role_day (role_id, day_number),
    KEY portal_service_usage_card (card_id),
    CONSTRAINT portal_service_usage_role_check CHECK (role_id BETWEEN 1 AND 126),
    CONSTRAINT portal_service_usage_slot_check CHECK (day_slot = MOD(MOD(day_number, 30) + 30, 30)),
    CONSTRAINT portal_service_usage_card_fk FOREIGN KEY (card_id) REFERENCES cards (id) ON DELETE CASCADE
) ENGINE=InnoDB;
