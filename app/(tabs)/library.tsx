import { useCallback, useState, type ReactNode } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { Bookmark, Database, ExternalLink, KeyRound, Languages } from 'lucide-react-native';
import { Input, Label, Skeleton, TextField } from 'heroui-native';
import { FlatList, KeyboardAvoidingView, Platform, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import Constants from 'expo-constants';
import { Image } from 'expo-image';
import {
  Action,
  DeskHeader,
  Empty,
  ErrorText,
  failure,
  openLink,
  prettyDate,
  success,
  ui,
} from '@/components/scout/DeskUI';
import { NewsCard } from '@/components/scout/NewsCard';
import { useNews, useSaved } from '@/lib/scout/news-store';
import { getKey, useConnection, webSession } from '@/lib/scout/connection';
import { clearTranslationCache, translationAvailable, useModel } from '@/lib/scout/translation';
import { apiProblem, clearVideoCache, invalidKey, testKey } from '@/lib/scout/youtube';
import { ink } from '@/lib/scout/theme';

function Panel({
  heading,
  icon,
  children,
}: {
  heading: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <View style={ui.panel}>
      <View style={styles.heading}>
        {icon}
        <Text accessibilityRole="header" style={[ui.heading, { flex: 1 }]}>
          {heading}
        </Text>
      </View>
      {children}
    </View>
  );
}
export default function Library() {
  const router = useRouter();
  const { items, ready, error: savedError, load } = useSaved();
  const { status, problem, check, download } = useModel();
  const { configured, status: connection, initialize, mark, remove, replace } = useConnection();
  const spaceAt = useNews((s) => s.space.updated);
  const youtubeAt = useNews((s) => s.youtube.updated);
  const clearFeed = useNews((s) => s.clear);
  const [key, setKey] = useState('');
  const [keyBusy, setKeyBusy] = useState('');
  const [keyError, setKeyError] = useState('');
  const [cacheState, setCacheState] = useState('');
  const [cacheBusy, setCacheBusy] = useState(false);
  useFocusEffect(
    useCallback(() => {
      void load();
      void check().then(() => {
        if (useModel.getState().status === 'Error') failure();
      });
      void initialize().catch(() => {
        setKeyError('Could not read the saved key.');
        failure();
      });
    }, [load, check, initialize]),
  );
  const doDownload = (repair = false) => {
    void download(repair).then(success).catch(failure);
  };
  const keyAction = async (action: 'save' | 'test' | 'remove') => {
    if (keyBusy) return;
    setKeyBusy(action);
    setKeyError('');
    try {
      if (action === 'save') {
        if (!key.trim() || /\s/.test(key.trim())) {
          setKeyError('Enter a valid API key without spaces.');
          failure();
          return;
        }
        await replace(key.trim());
        setKey('');
        success();
      } else if (action === 'remove') {
        await remove();
        setKey('');
        success();
      } else {
        const current = await getKey();
        if (!current) {
          setKeyError('Save a key first.');
          failure();
          return;
        }
        try {
          await testKey(current);
          mark('Connected');
          success();
        } catch (e) {
          if (invalidKey(e)) mark('Invalid');
          setKeyError(apiProblem(e));
          failure();
        }
      }
    } catch {
      setKeyError('Could not access the saved API key. Try again.');
      failure();
    } finally {
      setKeyBusy('');
    }
  };
  const clearCache = async () => {
    if (cacheBusy) return;
    setCacheBusy(true);
    setCacheState('');
    try {
      await load();
      if (!useSaved.getState().ready) throw new Error();
      await clearFeed();
      await clearTranslationCache(useSaved.getState().items);
      clearVideoCache();
      if (Platform.OS !== 'web') {
        await Image.clearDiskCache();
        await Image.clearMemoryCache();
      }
      setCacheState('Cache cleared.');
      success();
    } catch {
      setCacheState('Could not clear all cached data. Try again.');
      failure();
    } finally {
      setCacheBusy(false);
    }
  };
  const [resourcesError, setResourcesError] = useState('');
  return (
    <SafeAreaView className="px-safe" edges={['top', 'left', 'right']} style={ui.root}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <Animated.View entering={FadeIn} exiting={FadeOut}>
              <NewsCard story={item} library />
            </Animated.View>
          )}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={ui.frame}
          ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
          ListHeaderComponent={
            <>
              <DeskHeader title="Library" />
              <View style={styles.heading}>
                <Bookmark color={ink.accent} size={20} strokeWidth={1.75} />
                <Text style={ui.heading}>Saved Stories</Text>
              </View>
            </>
          }
          ListEmptyComponent={
            savedError ? (
              <Empty
                text="Could not open saved stories."
                action="Retry"
                onPress={() => void load()}
                error
              />
            ) : !ready ? (
              <Skeleton className="h-24 w-full rounded-2xl" />
            ) : (
              <Empty
                text="Stories you save will appear here."
                action="Browse Space News"
                onPress={() => router.navigate('/')}
              />
            )
          }
          ListFooterComponent={
            <View style={styles.sections}>
              <Panel
                heading="Offline Persian Translation"
                icon={<Languages color={ink.accent} size={19} strokeWidth={1.75} />}
              >
                <Text accessibilityLiveRegion="polite" style={styles.status}>
                  {status}
                </Text>
                {status === 'Unavailable' ? (
                  <Text style={ui.text}>{problem}</Text>
                ) : status === 'Error' ? (
                  <ErrorText>{problem}</ErrorText>
                ) : (
                  status !== 'Ready' && (
                    <Text style={ui.text}>
                      The first download requires internet. Wi‑Fi and mobile data both work.
                    </Text>
                  )
                )}
                {translationAvailable && (
                  <View style={ui.wrap}>
                    {status !== 'Ready' && (
                      <Action
                        title={
                          status === 'Error' ? 'Retry download' : 'Download Persian Language Pack'
                        }
                        busy={status === 'Downloading'}
                        disabled={status === 'Checking'}
                        onPress={() => doDownload()}
                        primary
                      />
                    )}
                    <Action
                      title="Check installation"
                      onPress={() =>
                        void check().then(() => {
                          if (useModel.getState().status === 'Error') failure();
                        })
                      }
                      disabled={status === 'Downloading' || status === 'Checking'}
                    />
                    {(status === 'Ready' || status === 'Error') && (
                      <Action title="Reinstall pack" onPress={() => doDownload(true)} />
                    )}
                  </View>
                )}
              </Panel>
              <Panel
                heading="API Connections"
                icon={<KeyRound color={ink.accent} size={19} strokeWidth={1.75} />}
              >
                <TextField>
                  <Label>
                    <Text style={ui.label}>YouTube Data API Key</Text>
                  </Label>
                  <Input
                    style={styles.keyInput}
                    value={key}
                    placeholder={configured ? 'Enter a replacement key' : 'Enter your API key'}
                    placeholderTextColor={ink.quiet}
                    onChangeText={setKey}
                    secureTextEntry
                    autoCorrect={false}
                    autoCapitalize="none"
                  />
                </TextField>
                <Text accessibilityLiveRegion="polite" style={styles.status}>
                  {connection}
                </Text>
                {webSession && (
                  <Text style={ui.small}>
                    The browser keeps your key only until you close or reload the app.
                  </Text>
                )}
                {!!keyError && <ErrorText>{keyError}</ErrorText>}
                <View style={ui.wrap}>
                  <Action
                    title={configured ? 'Replace key' : 'Save key'}
                    primary
                    onPress={() => void keyAction('save')}
                    busy={keyBusy === 'save'}
                    disabled={!key.trim() || !!keyBusy}
                  />
                  <Action
                    title="Test connection"
                    onPress={() => void keyAction('test')}
                    busy={keyBusy === 'test'}
                    disabled={!configured || !!keyBusy}
                  />
                  {configured && (
                    <Action
                      title="Remove key"
                      onPress={() => void keyAction('remove')}
                      busy={keyBusy === 'remove'}
                      disabled={!!keyBusy}
                    />
                  )}
                </View>
              </Panel>
              <Panel
                heading="App settings"
                icon={<Database color={ink.accent} size={19} strokeWidth={1.75} />}
              >
                <Text style={ui.text}>Version {Constants.expoConfig?.version ?? '1.0.0'}</Text>
                <Text style={ui.small}>
                  Space News: {spaceAt ? prettyDate(spaceAt) : 'Not synced'}
                  {'\n'}YouTube News: {youtubeAt ? prettyDate(youtubeAt) : 'Not synced'}
                </Text>
                {!!cacheState && (
                  <Text style={cacheState === 'Cache cleared.' ? ui.small : ui.error}>
                    {cacheState}
                  </Text>
                )}
                {!!resourcesError && <ErrorText>{resourcesError}</ErrorText>}
                <View style={ui.wrap}>
                  <Action title="Clear cache" onPress={() => void clearCache()} busy={cacheBusy} />
                  <Action
                    title="YouTube Help"
                    icon={<ExternalLink color={ink.accent} size={15} strokeWidth={1.75} />}
                    onPress={() =>
                      void openLink('https://support.google.com/youtube/').catch(() => {
                        setResourcesError('Could not open YouTube Help.');
                        failure();
                      })
                    }
                  />
                </View>
              </Panel>
            </View>
          }
        />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
const styles = StyleSheet.create({
  heading: { flexDirection: 'row', gap: 9, alignItems: 'center', marginBottom: 7 },
  sections: { gap: 14, marginTop: 18 },
  status: { color: ink.accent, fontWeight: '700', fontSize: 13 },
  keyInput: {
    backgroundColor: ink.raised,
    borderColor: ink.line,
    borderWidth: 1,
    color: ink.text,
    minHeight: 45,
    marginTop: 6,
  },
});
