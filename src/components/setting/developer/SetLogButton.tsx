import * as React from 'react';
import { useTranslation } from 'react-i18next';

import { logStore, LOGLEVEL } from '@utils/Logger';
import SettingListItem from '../helpers/SettingListItem';
import { SelectSettingEntry } from '../helpers/SettingEntry';
import { SelectDialogChildren } from '../SelectDialogWrapper';
import { Icons } from './enums';

const LogOptions = [
  LOGLEVEL.DEBUG,
  LOGLEVEL.INFO,
  LOGLEVEL.WARN,
  LOGLEVEL.ERROR,
  LOGLEVEL.CRITICAL,
  LOGLEVEL.NONE,
];

const { getState, setState } = logStore;

export default function SetLogButton({
  setCurrentSelectOption,
  setSelectVisible,
}: SelectDialogChildren<LOGLEVEL>) {
  const { t } = useTranslation();

  // HACK: doesnt render on my phone?!
  const logLevelString = [
    t('DeveloperSettings.LogLevel0'),
    t('DeveloperSettings.LogLevel1'),
    t('DeveloperSettings.LogLevel2'),
    t('DeveloperSettings.LogLevel3'),
    t('DeveloperSettings.LogLevel4'),
    t('DeveloperSettings.LogLevel5'),
  ];

  const selectLogLevel = () => {
    setSelectVisible(true);
    setCurrentSelectOption({
      options: LogOptions,
      renderOption: (option: number) => logLevelString[option],
      defaultIndex: getState().logLevel,
      onClose: () => setSelectVisible(false),
      onSubmit: (index: number) => {
        setState({ logLevel: index });
        setSelectVisible(false);
      },
      title: t('DeveloperSettings.LogLevelName'),
    } as SelectSettingEntry<number>);
  };

  return (
    <SettingListItem
      icon={Icons.setlog}
      settingName="LogLevel"
      onPress={selectLogLevel}
      settingCategory="DeveloperSettings"
      modifyDescription={val =>
        `${val}: ${logLevelString[getState().logLevel]}`
      }
    />
  );
}
