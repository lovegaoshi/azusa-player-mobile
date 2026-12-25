// import './wdyr'; // <--- first import
import { startupMark } from './src/utils/startupProfile';
import 'react-native-quick-base64';
import 'react-native-get-random-values';
import { AppRegistry } from 'react-native';
import TrackPlayer from 'react-native-track-player';
import 'react-native-gesture-handler';
import 'react-native-url-polyfill/auto';
import 'web-streams-polyfill/polyfill';

import App from './src/App';
import { PlaybackService } from './src/services';
import { name as appName } from './app.json';
import nodejs from '@utils/nodejs';

// All imports above (incl. App and PlaybackService module graphs) have now
// been evaluated; note useSetupPlayer's top-level appStartupInit has already
// been kicked off by then.
startupMark('js_entry_after_imports');

AppRegistry.registerComponent(appName, () => App); // codePush(App));
startupMark('js_entry_register_component_done');
nodejs?.start?.('main.js');
TrackPlayer.registerPlaybackService(() => PlaybackService);
startupMark('js_entry_register_playback_service_done');
