import { Host, Switch as MD3Switch } from '@expo/ui/jetpack-compose';
import { Switch } from 'react-native-paper';
import { StyleSheet, TextStyle, View, ViewStyle } from 'react-native';

import { useNoxSetting } from '@stores/useApp';
import { isAndroid } from '@utils/RNUtils';
import { PaperText as Text } from './ScaledText';

interface Props {
  value: boolean;
  onValueChange: (v: boolean) => void;
  color?: string;
}

interface LabeledProps extends Props {
  viewStyle: ViewStyle;
  textStyle: TextStyle;
  text: string;
}

export default function MySwitch(p: Props) {
  const playerSetting = useNoxSetting(state => state.playerSetting);
  const playerStyle = useNoxSetting(state => state.playerStyle);
  const isMD3E = isAndroid && playerSetting.md3slider;

  if (isMD3E) {
    return (
      <Host matchContents style={styles.hostStyle}>
        <MD3Switch
          {...p}
          colors={{ checkedTrackColor: p.color ?? playerStyle.colors.primary }}
          onCheckedChange={p.onValueChange}
        />
      </Host>
    );
  }
  return <Switch {...p} />;
}

export const LabeledSwitch = ({
  viewStyle,
  textStyle,
  text,
  value,
  onValueChange,
  color,
}: LabeledProps) => {
  const playerSetting = useNoxSetting(state => state.playerSetting);
  const isMD3E = isAndroid && playerSetting.md3slider;

  return (
    <View style={viewStyle}>
      <MySwitch value={value} onValueChange={onValueChange} color={color} />
      <Text style={[textStyle, isMD3E ? styles.md3eTextStyle : undefined]}>
        {text}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  hostStyle: {
    marginHorizontal: 2,
  },
  md3eTextStyle: { paddingLeft: 5 },
});
