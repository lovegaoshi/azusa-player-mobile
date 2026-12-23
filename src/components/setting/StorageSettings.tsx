import React, { useCallback, useEffect, useState } from 'react';
import { View, ScrollView, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Portal } from 'react-native-paper';

import {
  PaperText as Text,
  PaperListItem,
} from '@components/commonui/ScaledText';
import { useNoxSetting } from '@stores/useApp';
import { lsFiles, unlinkFiles } from '@utils/fs';
import { getFileSize } from '@utils/RNUtils';
import NoxCache from '@utils/Cache';
import useCleanCache from '@hooks/useCleanCache';
import SelectDialogWrapper, {
  SelectDialogChildren,
} from './SelectDialogWrapper';
import SetCacheButton from './developer/SetCacheButton';

type ConfirmType = 'cache' | 'orphan' | 'temp' | null;

const KB = 1024;
const MB = KB * 1024;
const GB = MB * 1024;

const formatBytes = (bytes: number) => {
  if (!bytes) return '0 B';
  if (bytes >= GB) return `${(bytes / GB).toFixed(2)} GB`;
  if (bytes >= MB) return `${(bytes / MB).toFixed(2)} MB`;
  if (bytes >= KB) return `${(bytes / KB).toFixed(2)} KB`;
  return `${bytes} B`;
};

/**
 * Settings page that summarises what is stored in the app's data folder
 * (media cache + temporary files) and provides buttons to remove them.
 */
function StorageSettingsContent({
  setCurrentSelectOption,
  setSelectVisible,
}: SelectDialogChildren<any>) {
  const { t } = useTranslation();
  const playerStyle = useNoxSetting(state => state.playerStyle);
  const { cleanOrphanedCache } = useCleanCache();

  const [loading, setLoading] = useState(true);
  const [tempDir, setTempDir] = useState('');
  const [tempFiles, setTempFiles] = useState<string[]>([]);
  const [tempSize, setTempSize] = useState(0);
  const [mediaCacheCount, setMediaCacheCount] = useState(0);
  const [confirmType, setConfirmType] = useState<ConfirmType>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const { dirpath, list } = await lsFiles();
      const sizes = await Promise.all(
        list.map(file => getFileSize(`${dirpath}/${file}`)),
      );
      const totalSize = sizes.reduce((acc, size) => acc + size, 0);
      setTempDir(dirpath);
      setTempFiles(list);
      setTempSize(totalSize);
      setMediaCacheCount(NoxCache.noxMediaCache.cacheSize());
    } catch (e) {
      console.error('[StorageSettings] refresh failed', e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const clearMediaCache = async () => {
    NoxCache.noxMediaCache.clearCache();
    setConfirmType(null);
    refresh();
  };

  const clearOrphaned = async () => {
    await cleanOrphanedCache();
    setConfirmType(null);
    refresh();
  };

  const clearTempFiles = async () => {
    const paths = tempFiles.map(file => `${tempDir}/${file}`);
    await unlinkFiles(paths);
    setConfirmType(null);
    refresh();
  };

  const confirmDialog = (
    <Portal>
      <Dialog
        visible={confirmType !== null}
        onDismiss={() => setConfirmType(null)}
        style={{ minHeight: 220 }}
      >
        <Dialog.Title>
          {confirmType === 'cache'
            ? t('StorageSettings.ClearCacheTitle')
            : confirmType === 'orphan'
              ? t('StorageSettings.ClearOrphanedTitle')
              : t('StorageSettings.ClearTempTitle')}
        </Dialog.Title>
        <Dialog.Content>
          <Text>{t('StorageSettings.ConfirmDesc')}</Text>
        </Dialog.Content>
        <Dialog.Actions>
          <Button onPress={() => setConfirmType(null)}>
            {t('Dialog.cancel')}
          </Button>
          <Button
            onPress={async () => {
              if (confirmType === 'cache') await clearMediaCache();
              else if (confirmType === 'orphan') await clearOrphaned();
              else if (confirmType === 'temp') await clearTempFiles();
            }}
          >
            {t('Dialog.ok')}
          </Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );

  return (
    <View
      style={[
        styles.container,
        { backgroundColor: playerStyle.customColors.maskedBackgroundColor },
      ]}
    >
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.refreshRow}>
          <Button onPress={refresh} style={{ marginHorizontal: 16 }}>
            {t('StorageSettings.Refresh')}
          </Button>
        </View>
        {tempDir && (
          <Text style={styles.pathText}>
            {t('StorageSettings.DataFolderPath')}: {tempDir}
          </Text>
        )}

        {loading ? (
          <View style={styles.loading}>
            <Text>{t('StorageSettings.Loading')}</Text>
          </View>
        ) : (
          <>
            <SetCacheButton
              setCurrentSelectOption={setCurrentSelectOption}
              setSelectVisible={setSelectVisible}
            />
            <PaperListItem
              title={t('StorageSettings.MediaCacheName')}
              description={t('StorageSettings.MediaCacheDesc', {
                val: mediaCacheCount,
              })}
              onPress={() => setConfirmType('cache')}
              right={() => (
                <Button
                  mode="text"
                  onPress={() => setConfirmType('cache')}
                  style={{ marginRight: -12 }}
                >
                  {t('StorageSettings.Clear')}
                </Button>
              )}
            />
            <PaperListItem
              title={t('StorageSettings.OrphanedCacheName')}
              description={t('StorageSettings.OrphanedCacheDesc')}
              onPress={() => setConfirmType('orphan')}
              right={() => (
                <Button
                  mode="text"
                  onPress={() => setConfirmType('orphan')}
                  style={{ marginRight: -12 }}
                >
                  {t('StorageSettings.Clear')}
                </Button>
              )}
            />
            <PaperListItem
              title={t('StorageSettings.TempFilesName')}
              description={t('StorageSettings.TempFilesDesc', {
                val: tempFiles.length,
                size: formatBytes(tempSize),
              })}
              onPress={() => setConfirmType('temp')}
              right={() => (
                <Button
                  mode="text"
                  onPress={() => setConfirmType('temp')}
                  style={{ marginRight: -12 }}
                >
                  {t('StorageSettings.Clear')}
                </Button>
              )}
            />
          </>
        )}
      </ScrollView>
      {confirmDialog}
    </View>
  );
}

export default function StorageSettings() {
  return (
    <SelectDialogWrapper Children={p => <StorageSettingsContent {...p} />} />
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  sectionTitle: {
    fontSize: 20,
    fontWeight: '600',
    marginBottom: 12,
    textAlign: 'center',
  },
  pathText: {
    fontSize: 12,
    color: 'rgba(0,0,0,0.5)',
    marginBottom: 16,
    textAlign: 'center',
  },
  loading: {
    paddingVertical: 40,
    alignItems: 'center',
  },
  refreshRow: {
    marginTop: 20,
  },
});
