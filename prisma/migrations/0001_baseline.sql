-- Baseline for Cloudflare D1 (SQLite), replacing the PostgreSQL migration
-- history that ended at 20260808120000_index_motif_filter_and_deal_order.
--
-- Generated with `prisma migrate diff --from-empty`, then edited by hand for
-- what Prisma's schema cannot say (the NOCASE collation on "Tag"."name") and
-- for the authorization rows every database needs. Vectors are not here: they
-- live in Vectorize, see "InterpretationEmbedding".

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "email" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "name" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "UserImage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "altText" TEXT,
    "objectKey" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "userId" TEXT NOT NULL,
    CONSTRAINT "UserImage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Password" (
    "hash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    CONSTRAINT "Password_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "expirationDate" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "userId" TEXT NOT NULL,
    CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Permission" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "access" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Role" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Verification" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "type" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "secret" TEXT NOT NULL,
    "algorithm" TEXT NOT NULL,
    "digits" INTEGER NOT NULL,
    "period" INTEGER NOT NULL,
    "charSet" TEXT NOT NULL,
    "expiresAt" DATETIME
);

-- CreateTable
CREATE TABLE "Passkey" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "aaguid" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "publicKey" BLOB NOT NULL,
    "userId" TEXT NOT NULL,
    "webauthnUserId" TEXT NOT NULL,
    "counter" BIGINT NOT NULL,
    "deviceType" TEXT NOT NULL,
    "backedUp" BOOLEAN NOT NULL,
    "transports" TEXT,
    CONSTRAINT "Passkey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Artist" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "name" TEXT NOT NULL,
    "wikiDataId" TEXT
);

-- CreateTable
CREATE TABLE "Resource" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "artist_id" INTEGER,
    "title" TEXT,
    "title_en" TEXT,
    "not_before" INTEGER,
    "not_after" INTEGER,
    "location" TEXT,
    "institution" TEXT,
    "institution_id" INTEGER,
    "path" TEXT,
    "objectKey" TEXT,
    "wikiDataId" TEXT,
    "highlight" BOOLEAN NOT NULL DEFAULT false,
    "shuffle" REAL NOT NULL DEFAULT (abs(random()) / 9223372036854775807.0),
    CONSTRAINT "Resource_artist_id_fkey" FOREIGN KEY ("artist_id") REFERENCES "Artist" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Resource_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "Institution" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Institution" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "name" TEXT NOT NULL,
    "wikiDataId" TEXT,
    "imageUrl" TEXT,
    "objectKey" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "deletedAt" DATETIME
);

-- CreateTable
CREATE TABLE "WikiDataVerification" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "notes" TEXT,
    "verifiedAt" DATETIME,
    "verifiedById" TEXT,
    "artistId" INTEGER,
    "resourceId" INTEGER,
    "institutionId" INTEGER,
    CONSTRAINT "WikiDataVerification_verifiedById_fkey" FOREIGN KEY ("verifiedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "WikiDataVerification_artistId_fkey" FOREIGN KEY ("artistId") REFERENCES "Artist" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WikiDataVerification_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "Resource" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WikiDataVerification_institutionId_fkey" FOREIGN KEY ("institutionId") REFERENCES "Institution" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Interpretation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "resource_id" INTEGER NOT NULL,
    "level" INTEGER NOT NULL,
    "body" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'EDITORIAL',
    "authorId" TEXT,
    "citation" TEXT,
    "publishedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Interpretation_resource_id_fkey" FOREIGN KEY ("resource_id") REFERENCES "Resource" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Interpretation_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "InterpretationEmbedding" (
    "interpretation_id" TEXT NOT NULL PRIMARY KEY,
    "resource_id" INTEGER NOT NULL,
    "level" INTEGER NOT NULL,
    "model" TEXT NOT NULL,
    "input_hash" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "InterpretationEmbedding_interpretation_id_fkey" FOREIGN KEY ("interpretation_id") REFERENCES "Interpretation" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "InterpretationEmbedding_resource_id_fkey" FOREIGN KEY ("resource_id") REFERENCES "Resource" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Relation" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "resource_id_1" INTEGER NOT NULL,
    "resource_id_2" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    CONSTRAINT "Relation_resource_id_1_fkey" FOREIGN KEY ("resource_id_1") REFERENCES "Resource" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Relation_resource_id_2_fkey" FOREIGN KEY ("resource_id_2") REFERENCES "Resource" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Tag" (
    "id" TEXT NOT NULL PRIMARY KEY,
    -- NOCASE so the motif filter's equality ignores case and still uses
    -- "Tag_name_language_idx". It folds ASCII only; Prisma has no collation
    -- attribute for SQLite, so this lives only in the migration.
    "name" TEXT NOT NULL COLLATE NOCASE,
    "language" TEXT NOT NULL,
    "category" TEXT,
    "safety" TEXT,
    "human" INTEGER NOT NULL DEFAULT 0,
    "ai_gpt_4o" INTEGER NOT NULL DEFAULT 0
);

-- CreateTable
CREATE TABLE "Tagging" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "resource_id" INTEGER NOT NULL,
    "tag_id" TEXT NOT NULL,
    "frequency" INTEGER NOT NULL,
    CONSTRAINT "Tagging_resource_id_fkey" FOREIGN KEY ("resource_id") REFERENCES "Resource" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Tagging_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "Tag" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Favorite" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT NOT NULL,
    "resourceId" INTEGER NOT NULL,
    CONSTRAINT "Favorite_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Favorite_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "Resource" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "DriftVerdict" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "drift_id" TEXT NOT NULL,
    "user_id" TEXT,
    "resource_id" INTEGER NOT NULL,
    "verdict" TEXT NOT NULL,
    "origin" TEXT NOT NULL DEFAULT 'SPREAD',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "DriftVerdict_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "DriftVerdict_resource_id_fkey" FOREIGN KEY ("resource_id") REFERENCES "Resource" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Music" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "source" TEXT NOT NULL,
    "track_name" TEXT NOT NULL,
    "artist_name" TEXT NOT NULL,
    "album" TEXT NOT NULL,
    "isrc" TEXT NOT NULL,
    "spotify_id" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "genre" TEXT NOT NULL,
    "release_year" INTEGER NOT NULL,
    "youtube_url" TEXT NOT NULL DEFAULT '',
    "highlight" BOOLEAN NOT NULL DEFAULT false
);

-- CreateTable
CREATE TABLE "Confession" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "confession" TEXT NOT NULL,
    "likeCount" INTEGER NOT NULL DEFAULT 0,
    "musicExp" TEXT,
    "artExp" TEXT,
    "mood" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "deletedAt" DATETIME,
    "score" INTEGER
);

-- CreateTable
CREATE TABLE "ConfessionMusic" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "confessionId" INTEGER NOT NULL,
    "musicId" INTEGER NOT NULL,
    CONSTRAINT "ConfessionMusic_confessionId_fkey" FOREIGN KEY ("confessionId") REFERENCES "Confession" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ConfessionMusic_musicId_fkey" FOREIGN KEY ("musicId") REFERENCES "Music" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ConfessionArt" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "confessionId" INTEGER NOT NULL,
    "artId" INTEGER NOT NULL,
    CONSTRAINT "ConfessionArt_confessionId_fkey" FOREIGN KEY ("confessionId") REFERENCES "Confession" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ConfessionArt_artId_fkey" FOREIGN KEY ("artId") REFERENCES "Resource" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Comment" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "confessionId" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "deletedAt" DATETIME,
    CONSTRAINT "Comment_confessionId_fkey" FOREIGN KEY ("confessionId") REFERENCES "Confession" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PdfDownload" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "fileName" TEXT NOT NULL,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "country" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "SearchSubmission" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "query" TEXT NOT NULL
);

-- CreateTable
CREATE TABLE "_PermissionToRole" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,
    CONSTRAINT "_PermissionToRole_A_fkey" FOREIGN KEY ("A") REFERENCES "Permission" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "_PermissionToRole_B_fkey" FOREIGN KEY ("B") REFERENCES "Role" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "_RoleToUser" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,
    CONSTRAINT "_RoleToUser_A_fkey" FOREIGN KEY ("A") REFERENCES "Role" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "_RoleToUser_B_fkey" FOREIGN KEY ("B") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- CreateIndex
CREATE UNIQUE INDEX "UserImage_userId_key" ON "UserImage"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Password_userId_key" ON "Password"("userId");

-- CreateIndex
CREATE INDEX "Session_userId_idx" ON "Session"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Permission_action_entity_access_key" ON "Permission"("action", "entity", "access");

-- CreateIndex
CREATE UNIQUE INDEX "Role_name_key" ON "Role"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Verification_target_type_key" ON "Verification"("target", "type");

-- CreateIndex
CREATE INDEX "Passkey_userId_idx" ON "Passkey"("userId");

-- CreateIndex
CREATE INDEX "Artist_name_idx" ON "Artist"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Resource_objectKey_key" ON "Resource"("objectKey");

-- CreateIndex
CREATE INDEX "Resource_artist_id_idx" ON "Resource"("artist_id");

-- CreateIndex
CREATE INDEX "Resource_highlight_idx" ON "Resource"("highlight");

-- CreateIndex
CREATE INDEX "Resource_title_location_idx" ON "Resource"("title", "location");

-- CreateIndex
CREATE INDEX "Resource_institution_id_idx" ON "Resource"("institution_id");

-- CreateIndex
CREATE INDEX "Resource_shuffle_id_idx" ON "Resource"("shuffle", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Institution_wikiDataId_key" ON "Institution"("wikiDataId");

-- CreateIndex
CREATE UNIQUE INDEX "Institution_objectKey_key" ON "Institution"("objectKey");

-- CreateIndex
CREATE INDEX "Institution_name_idx" ON "Institution"("name");

-- CreateIndex
CREATE UNIQUE INDEX "WikiDataVerification_artistId_key" ON "WikiDataVerification"("artistId");

-- CreateIndex
CREATE UNIQUE INDEX "WikiDataVerification_resourceId_key" ON "WikiDataVerification"("resourceId");

-- CreateIndex
CREATE UNIQUE INDEX "WikiDataVerification_institutionId_key" ON "WikiDataVerification"("institutionId");

-- CreateIndex
CREATE INDEX "Interpretation_resource_id_level_publishedAt_idx" ON "Interpretation"("resource_id", "level", "publishedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Interpretation_resource_id_level_key" ON "Interpretation"("resource_id", "level");

-- CreateIndex
CREATE INDEX "InterpretationEmbedding_resource_id_idx" ON "InterpretationEmbedding"("resource_id");

-- CreateIndex
CREATE INDEX "InterpretationEmbedding_level_idx" ON "InterpretationEmbedding"("level");

-- CreateIndex
CREATE INDEX "Relation_resource_id_1_resource_id_2_type_idx" ON "Relation"("resource_id_1", "resource_id_2", "type");

-- CreateIndex
CREATE INDEX "Tag_name_language_idx" ON "Tag"("name", "language");

-- CreateIndex
CREATE INDEX "Tag_category_safety_idx" ON "Tag"("category", "safety");

-- CreateIndex
CREATE INDEX "Tagging_resource_id_tag_id_idx" ON "Tagging"("resource_id", "tag_id");

-- CreateIndex
CREATE INDEX "Tagging_tag_id_idx" ON "Tagging"("tag_id");

-- CreateIndex
CREATE UNIQUE INDEX "Favorite_userId_resourceId_key" ON "Favorite"("userId", "resourceId");

-- CreateIndex
CREATE INDEX "DriftVerdict_drift_id_createdAt_idx" ON "DriftVerdict"("drift_id", "createdAt");

-- CreateIndex
CREATE INDEX "DriftVerdict_user_id_idx" ON "DriftVerdict"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "DriftVerdict_drift_id_resource_id_key" ON "DriftVerdict"("drift_id", "resource_id");

-- CreateIndex
CREATE UNIQUE INDEX "Music_isrc_key" ON "Music"("isrc");

-- CreateIndex
CREATE UNIQUE INDEX "Music_spotify_id_key" ON "Music"("spotify_id");

-- CreateIndex
CREATE INDEX "Music_highlight_idx" ON "Music"("highlight");

-- CreateIndex
CREATE UNIQUE INDEX "_PermissionToRole_AB_unique" ON "_PermissionToRole"("A", "B");

-- CreateIndex
CREATE INDEX "_PermissionToRole_B_index" ON "_PermissionToRole"("B");

-- CreateIndex
CREATE UNIQUE INDEX "_RoleToUser_AB_unique" ON "_RoleToUser"("A", "B");

-- CreateIndex
CREATE INDEX "_RoleToUser_B_index" ON "_RoleToUser"("B");


-- Seed the authorization data required by signup and permission checks.
INSERT INTO "Permission" ("id", "action", "entity", "access", "description", "createdAt", "updatedAt") VALUES
    ('clnf2zvli0000pcou3zzzzome', 'create', 'user', 'own', '', strftime('%Y-%m-%dT%H:%M:%f+00:00'), strftime('%Y-%m-%dT%H:%M:%f+00:00')),
    ('clnf2zvll0001pcouly1310ku', 'create', 'user', 'any', '', strftime('%Y-%m-%dT%H:%M:%f+00:00'), strftime('%Y-%m-%dT%H:%M:%f+00:00')),
    ('clnf2zvll0002pcouka7348re', 'read', 'user', 'own', '', strftime('%Y-%m-%dT%H:%M:%f+00:00'), strftime('%Y-%m-%dT%H:%M:%f+00:00')),
    ('clnf2zvlm0003pcouea4dee51', 'read', 'user', 'any', '', strftime('%Y-%m-%dT%H:%M:%f+00:00'), strftime('%Y-%m-%dT%H:%M:%f+00:00')),
    ('clnf2zvlm0004pcou2guvolx5', 'update', 'user', 'own', '', strftime('%Y-%m-%dT%H:%M:%f+00:00'), strftime('%Y-%m-%dT%H:%M:%f+00:00')),
    ('clnf2zvln0005pcoun78ps5ap', 'update', 'user', 'any', '', strftime('%Y-%m-%dT%H:%M:%f+00:00'), strftime('%Y-%m-%dT%H:%M:%f+00:00')),
    ('clnf2zvlo0006pcouyoptc5jp', 'delete', 'user', 'own', '', strftime('%Y-%m-%dT%H:%M:%f+00:00'), strftime('%Y-%m-%dT%H:%M:%f+00:00')),
    ('clnf2zvlo0007pcouw1yzoyam', 'delete', 'user', 'any', '', strftime('%Y-%m-%dT%H:%M:%f+00:00'), strftime('%Y-%m-%dT%H:%M:%f+00:00'));

INSERT INTO "Role" ("id", "name", "description", "createdAt", "updatedAt") VALUES
    ('clnf2zvlw000gpcour6dyyuh6', 'admin', '', strftime('%Y-%m-%dT%H:%M:%f+00:00'), strftime('%Y-%m-%dT%H:%M:%f+00:00')),
    ('clnf2zvlx000hpcou5dfrbegs', 'user', '', strftime('%Y-%m-%dT%H:%M:%f+00:00'), strftime('%Y-%m-%dT%H:%M:%f+00:00')),
    -- Gates the Städel working area; carries no permissions of its own.
    ('cmf0staedelresearcher0001', 'researcher', 'Access to unlisted research working areas.', strftime('%Y-%m-%dT%H:%M:%f+00:00'), strftime('%Y-%m-%dT%H:%M:%f+00:00'));

INSERT INTO "_PermissionToRole" ("A", "B") VALUES
    ('clnf2zvli0000pcou3zzzzome', 'clnf2zvlx000hpcou5dfrbegs'),
    ('clnf2zvll0001pcouly1310ku', 'clnf2zvlw000gpcour6dyyuh6'),
    ('clnf2zvll0002pcouka7348re', 'clnf2zvlx000hpcou5dfrbegs'),
    ('clnf2zvlm0003pcouea4dee51', 'clnf2zvlw000gpcour6dyyuh6'),
    ('clnf2zvlm0004pcou2guvolx5', 'clnf2zvlx000hpcou5dfrbegs'),
    ('clnf2zvln0005pcoun78ps5ap', 'clnf2zvlw000gpcour6dyyuh6'),
    ('clnf2zvlo0006pcouyoptc5jp', 'clnf2zvlx000hpcou5dfrbegs'),
    ('clnf2zvlo0007pcouw1yzoyam', 'clnf2zvlw000gpcour6dyyuh6');
