import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import { Button, TextInput } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import useNoxSetting from '@stores/useApp';
import useSnack from '@stores/useSnack';
import { RenderSetting } from '../helpers/RenderSetting';
import { getSecure } from '@utils/ChromeStorageAPI';
import { StorageKeys } from '@enums/Storage';
import {
  DEFAULT_GEMINI_MODEL,
  setGeminiApiKey,
  setGeminiModel,
  testGemini,
} from '@utils/ai/gemini';

export default function AISettingsView() {
  const { t } = useTranslation();
  const playerStyle = useNoxSetting(state => state.playerStyle);
  const playerSetting = useNoxSetting(state => state.playerSetting);
  const setPlayerSetting = useNoxSetting(state => state.setPlayerSetting);
  const setSnack = useSnack(state => state.setSnack);
  const [apiKey, setApiKey] = useState('');

  useEffect(() => {
    // the API key lives only in SecureStore, never in playerSetting
    getSecure(StorageKeys.GEMINI_API_KEY).then(v => {
      if (typeof v === 'string') setApiKey(v);
    });
  }, []);

  const onTest = () =>
    setSnack({
      snackMsg: {
        processing: t('AISettings.testAIProcessing'),
        success: t('AISettings.testAISuccess'),
        fail: t('AISettings.testAIFailed'),
      },
      processFunction: async () => {
        if (!playerSetting.enableAI)
          throw new Error('AI is disabled in settings');
        // on-device AI is not implemented yet: fail rather than silently
        // falling back to the cloud model.
        if (playerSetting.useOnDeviceAI)
          throw new Error('On-device AI is not implemented yet');
        await testGemini();
      },
    });

  return (
    <View
      style={{
        backgroundColor: playerStyle.customColors.maskedBackgroundColor,
        flex: 1,
      }}
    >
      <ScrollView>
        <RenderSetting
          item={{ settingName: 'enableAI', settingCategory: 'AISettings' }}
        />
        <RenderSetting
          item={{
            settingName: 'useOnDeviceAI',
            settingCategory: 'AISettings',
          }}
        />
        <TextInput
          label={t('AISettings.geminiApiKeyLabel')}
          placeholder={t('AISettings.geminiApiKeyPlaceholder')}
          value={apiKey}
          secureTextEntry
          selectTextOnFocus
          selectionColor={playerStyle.customColors.textInputSelectionColor}
          onChangeText={setApiKey}
          onEndEditing={e => {
            setApiKey(e.nativeEvent.text);
            // persists to SecureStore and re-initializes the global model
            setGeminiApiKey(e.nativeEvent.text);
          }}
        />
        <TextInput
          label={t('AISettings.geminiModelLabel')}
          placeholder={DEFAULT_GEMINI_MODEL}
          defaultValue={playerSetting.geminiModel || DEFAULT_GEMINI_MODEL}
          selectTextOnFocus
          selectionColor={playerStyle.customColors.textInputSelectionColor}
          onEndEditing={e => {
            const name = e.nativeEvent.text.trim() || DEFAULT_GEMINI_MODEL;
            setPlayerSetting({ geminiModel: name });
            setGeminiModel(name);
          }}
        />
        <Button mode="contained" onPress={onTest}>
          {t('AISettings.testAIButton')}
        </Button>
      </ScrollView>
    </View>
  );
}
