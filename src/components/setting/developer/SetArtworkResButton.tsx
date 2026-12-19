import * as React from 'react';

import { useNoxSetting } from '@stores/useApp';
import SelectSetting from '../helpers/SelectSetting';
import { SelectDialogChildren } from '../SelectDialogWrapper';
import { Icons } from './enums';

const ArtworkResOptions = [0, 240, 360, 480, 720, 1080];

// refactors anything depends on playerSetting out into its own component
export default function SetArtworkResButton({
  setCurrentSelectOption,
  setSelectVisible,
}: SelectDialogChildren<any>) {
  const playerSetting = useNoxSetting(state => state.playerSetting);

  return (
    <SelectSetting
      setVisible={setSelectVisible}
      setCurrentOption={setCurrentSelectOption}
      options={ArtworkResOptions}
      renderOption={(option: number) => `${option}p`}
      settingKey="artworkRes"
      icon={Icons.ArtworkRes}
      settingCategory="DeveloperSettings"
      modifyDescription={v => `${v}: ${playerSetting.artworkRes}p`}
    />
  );
}
