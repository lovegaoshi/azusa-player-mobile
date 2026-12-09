import { StyleSheet } from 'react-native';
import QRCodeStyled from 'react-native-qrcode-styled';

interface Props {
  size?: number;
  data?: string;
}
export default function APMQRCode({ data = 'dummydata', size = 250 }: Props) {
  return (
    <QRCodeStyled
      data={data}
      style={styles.svg}
      size={size}
      padding={25}
      pieceBorderRadius={'50%'}
      isPiecesGlued
      gradient={{
        type: 'linear',
        options: {
          start: [0, 0],
          end: [1, 1],
          colors: ['#da0c8b', '#00bfff'],
          locations: [0, 1],
        },
      }}
      outerEyesOptions={{
        topLeft: {
          borderRadius: ['40%', '40%', 0, '40%'],
        },
        topRight: {
          borderRadius: ['40%', '40%', '40%'],
        },
        bottomLeft: {
          borderRadius: ['40%', 0, '40%', '40%'],
        },
      }}
      logo={{
        href: require('@assets/icons/apm-logo.png'),
        padding: 4,
        // scale: 0.8,
        // hidePieces: false,
        // ... any other svg Image props (x, y, preserveAspectRatio, opacity, ...etc)
      }}
    />
  );
}

const styles = StyleSheet.create({
  svg: {
    backgroundColor: 'white',
    borderRadius: 16,
    overflow: 'hidden',
  },
});
