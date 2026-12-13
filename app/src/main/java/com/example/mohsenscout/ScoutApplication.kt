package com.example.mohsenscout

import android.app.Application
import com.example.mohsenscout.data.NetworkClient
import com.example.mohsenscout.data.PhotoQualityHelper
import com.example.mohsenscout.data.local.AppDatabase
import com.example.mohsenscout.data.local.NewsRepository
import com.example.mohsenscout.data.local.PreferencesRepository
import com.example.mohsenscout.data.local.ResearchRepository
import com.example.mohsenscout.data.scout.ScoutWorkbookEngine
import com.example.mohsenscout.data.translation.ScoutTranslator
import com.example.mohsenscout.data.youtube.TubeScopeAnalyzer
import com.example.mohsenscout.data.youtube.YouTubeApiClient
import com.example.mohsenscout.data.youtube.YouTubeFallback
import coil.ImageLoader
import coil.ImageLoaderFactory
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

class ScoutApplication : Application(), ImageLoaderFactory {
    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    lateinit var database: AppDatabase
        private set
    lateinit var preferencesRepository: PreferencesRepository
        private set
    lateinit var researchRepository: ResearchRepository
        private set
    lateinit var newsRepository: NewsRepository
        private set
    lateinit var youTubeApiClient: YouTubeApiClient
        private set
    lateinit var youTubeFallback: YouTubeFallback
        private set
    lateinit var tubeScopeAnalyzer: TubeScopeAnalyzer
        private set
    lateinit var translator: ScoutTranslator
        private set
    lateinit var scoutWorkbookEngine: ScoutWorkbookEngine
        private set

    override fun onCreate() {
        super.onCreate()
        database = AppDatabase.getInstance(this)
        val dao = database.scoutDao()
        preferencesRepository = PreferencesRepository(this)
        researchRepository = ResearchRepository(this, dao, preferencesRepository)
        newsRepository = NewsRepository(dao, researchRepository)
        youTubeApiClient = YouTubeApiClient(preferencesRepository)
        youTubeFallback = YouTubeFallback(dao)
        tubeScopeAnalyzer = TubeScopeAnalyzer(youTubeApiClient, preferencesRepository)
        translator = ScoutTranslator(this, dao, preferencesRepository)
        scoutWorkbookEngine = ScoutWorkbookEngine(this, youTubeApiClient, preferencesRepository)

        appScope.launch {
            researchRepository.ensureDefaultGlossary()
            translator.checkOfflinePackStatus()
        }
    }

    override fun newImageLoader(): ImageLoader {
        return ImageLoader.Builder(this)
            .okHttpClient {
                NetworkClient.okHttp.newBuilder()
                    .addInterceptor { chain ->
                        val orig = chain.request()
                        val req = orig.newBuilder()
                            .header("User-Agent", PhotoQualityHelper.CHROME_MOBILE_UA)
                            .header("Accept", PhotoQualityHelper.NATIVE_ACCEPT)
                            .apply {
                                val u = orig.url.toString()
                                val ref = PhotoQualityHelper.nativeImageHeadersFor(u)["Referer"]
                                if (ref != null && orig.header("Referer") == null) {
                                    header("Referer", ref)
                                }
                            }
                            .build()
                        chain.proceed(req)
                    }
                    .build()
            }
            .crossfade(true)
            .build()
    }
}
