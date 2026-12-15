-- Migração 001: núcleo de multiusuário com isolamento por tenant (rollback)
DROP TABLE IF EXISTS tenants;
