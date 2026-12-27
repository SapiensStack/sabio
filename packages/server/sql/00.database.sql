CREATE DATABASE `sabio-db` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

CREATE USER 'sabio-db-dev-user'@'%' IDENTIFIED BY 'hUF52AyYAugCRG9m';

GRANT ALL PRIVILEGES ON `sabio-db`.* TO 'sabio-db-dev-user'@'%';

FLUSH PRIVILEGES;
