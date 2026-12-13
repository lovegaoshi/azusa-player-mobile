import { Alert } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import i18n from 'i18next';

import { getLog, resetLog } from '@utils/Logger';

export default function log(logs = getLog()) {
  Alert.alert(
    i18n.t('DeveloperSettings.LogName'),
    logs,
    [
      { text: i18n.t('Dialog.clear'), onPress: () => resetLog() },
      {
        text: i18n.t('Dialog.copy'),
        onPress: () => Clipboard.setStringAsync(logs),
      },
      { text: i18n.t('Dialog.ok'), onPress: () => undefined },
    ],
    { cancelable: true },
  );
}
