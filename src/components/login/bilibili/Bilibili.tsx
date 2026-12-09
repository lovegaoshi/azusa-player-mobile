import * as React from 'react';
import { View, StyleSheet, ScrollView, Linking } from 'react-native';
import { Avatar, Button } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import CookieManager from '@preeternal/react-native-cookie-manager';
import { SafeAreaView } from 'react-native-safe-area-context';

import QRCode from '@components/commonui/StyledQRCode';
import { useNoxSetting } from '@stores/useApp';
import { logger } from '@utils/Logger';
import GenericInputDialog from '../../dialogs/GenericInputDialog';
import BiliSelectFavButtton from './BiliSelectFavButtton';
import { BiliLogin } from './useBiliLoginApp';
import useSnack from '@stores/useSnack';
import { styles as gStyles } from '@components/style';
import { PaperText as Text } from '@components/commonui/ScaledText';
import ActivityIndicator from '@components/commonui/ActivityIndicator';

const domain = 'https://bilibili.com';

interface LoginPageProps {
  biliLogin: BiliLogin;
}

interface LogginginPageProps extends LoginPageProps {
  setInputCookieVisible: React.Dispatch<React.SetStateAction<boolean>>;
}
const LoggedInPage = ({ biliLogin }: LoginPageProps) => {
  const { t } = useTranslation();
  const { loginInfo, setLoginInfo } = biliLogin;

  const logout = () => {
    setLoginInfo(null);
    CookieManager.clearAll();
  };

  if (!loginInfo) return <></>;

  return (
    <View style={styles.loggedInContainerStyle}>
      <View style={styles.avatarContainerStyle}>
        <Avatar.Image source={{ uri: loginInfo.avatar }} />
        <View style={styles.avatarUsernameStyle}>
          <Text variant="headlineSmall">{loginInfo.name}</Text>
          <Button onPress={logout}>{t('Login.Logout')}</Button>
        </View>
      </View>
      <BiliSelectFavButtton />
      <Text>{t('Login.Disclaimer')}</Text>
    </View>
  );
};

const LoginPage = ({
  biliLogin,
  setInputCookieVisible,
}: LogginginPageProps) => {
  const { t } = useTranslation();
  const setSnack = useSnack(state => state.setSnack);
  const { qrcode, setQrCode, setQrCodeKey, setQrCodeExpire, getQRLoginReq } =
    biliLogin;

  const generateBiliQRCode = async () => {
    const processFunction = async () => {
      const qrCodeReq = await getQRLoginReq();
      setQrCode(qrCodeReq.url);
      setQrCodeKey(qrCodeReq.key);
      setQrCodeExpire(qrCodeReq.expire);
    };

    setSnack({
      snackMsg: {
        processing: t('Login.BilibiliLoginQRGeneration'),
        success: t('Login.BilibiliLoginQRGenerated'),
        fail: t('Login.BilibiliLoginQRGenerateFailed'),
      },
      processFunction,
    });
  };

  return (
    <ScrollView contentContainerStyle={styles.textContainerStyle}>
      <Text style={styles.notLoginTextStyle}>
        {t('Login.BilibiliNotLoggedIn')}
      </Text>
      <View style={styles.inputButtonContainerStyle} />
      {qrcode !== '' ? (
        <Button
          mode={'contained-tonal'}
          onPress={() => Linking.openURL(qrcode)}
        >
          {t('Login.BilibiliLoginViaApp')}
        </Button>
      ) : (
        <Button mode="contained-tonal" onPress={generateBiliQRCode}>
          {t('Login.BilibiliLoginButton')}
        </Button>
      )}
      <View style={styles.inputButtonContainerStyle}>
        <Button
          mode="contained-tonal"
          onPress={() => setInputCookieVisible(true)}
        >
          {t('Login.BilibiliCookieInputButton')}
        </Button>
      </View>
      <Text>{t('Login.Disclaimer')}</Text>
      {qrcode !== '' && (
        <View style={styles.qrCodeContainerStyle}>
          <QRCode data={qrcode} size={300} />
        </View>
      )}
      <View style={styles.paddingBottomStyle} />
    </ScrollView>
  );
};

interface Props {
  biliLogin: BiliLogin;
}

export default function LoginBilibili({ biliLogin }: Props) {
  const { t } = useTranslation();
  const appRefresh = useNoxSetting(state => state.appRefresh);
  const [inputCookieVisible, setInputCookieVisible] = React.useState(false);
  const {
    loginInfo,
    initialize,
    clearQRLogin,
    getBiliLoginStatus,
    loginQRVerification,
    init,
  } = biliLogin;

  const manualInputCookies = async (input: { [key: string]: string }) => {
    try {
      if (input.SESSDATA.length > 0 && input.bili_jct.length > 0) {
        await CookieManager.set(domain, {
          name: 'SESSDATA',
          value: input.SESSDATA,
        });
        await CookieManager.set(domain, {
          name: 'bili_jct',
          value: input.bili_jct,
        });
        logger.debug('[setCookie] manually input cookie;');
        clearQRLogin();
        getBiliLoginStatus();
        // https://github.com/biliup/biliup-rs/issues/75
        // doesnt work:(
        // confirmWebQRCode(input.SESSDATA, input.bili_jct);
      } else if (
        input.access_token.length > 0 &&
        input.refresh_token.length > 0
      ) {
        await CookieManager.set(domain, {
          name: 'access_key',
          value: input.access_token,
        });
        await CookieManager.set(domain, {
          name: 'refresh_token',
          value: input.refresh_token,
        });
        loginQRVerification().then(() => getBiliLoginStatus());
      }
    } catch (e) {
      logger.error(`[setCookie] ${e}`);
    } finally {
      setInputCookieVisible(false);
    }
  };

  React.useEffect(() => {
    init();
    if (appRefresh) return;
    loginQRVerification();
  }, []);

  return (
    <SafeAreaView style={gStyles.flex}>
      {initialize ? (
        <ActivityIndicator size={100} />
      ) : loginInfo ? (
        <LoggedInPage biliLogin={biliLogin} />
      ) : (
        <LoginPage
          biliLogin={biliLogin}
          setInputCookieVisible={setInputCookieVisible}
        />
      )}
      <GenericInputDialog
        options={['SESSDATA', 'bili_jct', 'access_token', 'refresh_token']}
        visible={inputCookieVisible}
        title={t('Login.BilibiliCookieInputDialogTitle')}
        onClose={() => setInputCookieVisible(false)}
        onSubmit={manualInputCookies}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  paddingBottomStyle: { paddingBottom: 10 },
  notLoginTextStyle: {
    textAlign: 'center',
  },
  textContainerStyle: {
    alignContent: 'center',
    alignItems: 'center',
  },
  inputButtonContainerStyle: {
    paddingVertical: 10,
  },
  qrCodeContainerStyle: {
    paddingHorizontal: 20,
    paddingVertical: 20,
    backgroundColor: 'white',
  },
  loggedInContainerStyle: {
    paddingHorizontal: 5,
  },
  avatarContainerStyle: {
    flexDirection: 'row',
    paddingLeft: 20,
    paddingVertical: 10,
  },
  avatarUsernameStyle: {
    paddingLeft: 10,
  },
});
