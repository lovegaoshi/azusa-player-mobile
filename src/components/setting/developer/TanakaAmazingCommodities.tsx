import * as React from 'react';
import { Alert } from 'react-native';
import { useTranslation } from 'react-i18next';

import SettingListItem from '../helpers/SettingListItem';
import {
  getTakanaDesc,
  disableTanaka,
  enableTanaka,
} from '@hooks/useTanakaAmazingCommodities';
import { Icons } from './enums';

export default function SetTanakaButton() {
  const { t } = useTranslation();

  return (
    <SettingListItem
      icon={Icons.Tanaka}
      settingName="Tanaka"
      onPress={async () =>
        Alert.alert(
          t('DeveloperSettings.TanakaName'),
          await getTakanaDesc(),
          [
            { text: t('Dialog.nullify'), onPress: disableTanaka },
            { text: t('Dialog.ok'), onPress: enableTanaka },
          ],
          { cancelable: true },
        )
      }
      settingCategory="DeveloperSettings"
    />
  );
}
