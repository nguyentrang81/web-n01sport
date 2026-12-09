FROM mysql:8.0

ENV LANG=C.UTF-8

RUN printf "[client]\ndefault-character-set=utf8mb4\n[mysql]\ndefault-character-set=utf8mb4\n" > /etc/mysql/conf.d/utf8mb4.cnf

COPY database/install.sql /docker-entrypoint-initdb.d/01_install.sql
COPY database/seeds/002_full_roles_demo.sql /docker-entrypoint-initdb.d/02_seed_demo.sql
COPY deploy/fly-mysql/03_grant_app_user.sh /docker-entrypoint-initdb.d/03_grant_app_user.sh

RUN sed -i 's/\r$//' /docker-entrypoint-initdb.d/03_grant_app_user.sh \
    && chmod +x /docker-entrypoint-initdb.d/03_grant_app_user.sh

CMD ["mysqld", "--bind-address=*", "--character-set-server=utf8mb4", "--collation-server=utf8mb4_0900_ai_ci", "--log-bin-trust-function-creators=1", "--default-time-zone=+00:00"]
