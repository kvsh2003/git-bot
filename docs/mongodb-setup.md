# MongoDB Setup, Atlas & Backup Guide

Kaishi AI DevOps uses MongoDB exclusively with Mongoose ODM for both application data (19 collections) and the durable background job queue.

## 1. Local MongoDB (Docker Compose)

Docker Compose includes a private `mongo:7` service with a persistent volume (`kaishi_mongodb_data`):

```bash
docker compose up -d mongodb
```

Default local connection URI:
```env
MONGODB_URI=mongodb://localhost:27017/kaishi_ai_devops
```

## 2. Production MongoDB Atlas

1. Create a dedicated MongoDB Atlas cluster (M10+ recommended for production workloads).
2. Configure Network Access with private peering or static egress IP allowlists (never leave `0.0.0.0/0` open in production).
3. Create a least-privilege database user with `readWrite` on `kaishi_ai_devops`.
4. Set `MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/kaishi_ai_devops?retryWrites=true&w=majority`.

## 3. Replica-Set Requirements for Transactions

Atomic single-document operations (`findOneAndUpdate` job leasing, upsert deduplication) work on standalone MongoDB instances. If you enable multi-document ACID transactions in custom extensions, MongoDB must run as a **Replica Set** (default on MongoDB Atlas; for local dev, start `mongod --replSet rs0` and run `rs.initiate()`).

## 4. Backups & Restore

```bash
# Logical backup (mongodump)
mongodump --uri="$MONGODB_URI" --archive=kaishi-backup-$(date +%Y%m%d).gz --gzip

# Restore
mongorestore --uri="$MONGODB_URI" --archive=kaishi-backup-YYYYMMDD.gz --gzip --drop
```

For MongoDB Atlas, enable Continuous Cloud Backups with point-in-time recovery.

