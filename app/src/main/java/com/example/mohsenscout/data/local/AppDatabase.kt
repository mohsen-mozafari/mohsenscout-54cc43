package com.example.mohsenscout.data.local

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase

@Database(
    entities = [
        SavedStoryEntity::class,
        SavedVideoEntity::class,
        DeskSnapshotEntity::class,
        CachedArticleEntity::class,
        CachedTranslationEntity::class,
        ResearchProjectEntity::class,
        AnnotationEntity::class,
        TimestampNoteEntity::class,
        WatchlistEntity::class,
        GlossaryEntity::class,
        CustomSourceEntity::class,
        SavedSearchEntity::class,
        YouTubeQueryCacheEntity::class,
        HistoryEntity::class,
        SessionCacheEntity::class,
        DiagnosticLogEntity::class,
    ],
    version = 1,
    exportSchema = false,
)
abstract class AppDatabase : RoomDatabase() {
    abstract fun scoutDao(): ScoutDao

    companion object {
        @Volatile
        private var instance: AppDatabase? = null

        fun getInstance(context: Context): AppDatabase {
            return instance ?: synchronized(this) {
                instance ?: Room.databaseBuilder(
                    context.applicationContext,
                    AppDatabase::class.java,
                    "mohsen_scout.db",
                ).fallbackToDestructiveMigration(dropAllTables = true).build().also { instance = it }
            }
        }
    }
}
