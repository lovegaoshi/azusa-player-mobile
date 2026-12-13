import React, { useState } from 'react';
import { IconButton, TouchableRipple } from 'react-native-paper';
import { View, StyleSheet } from 'react-native';
import FlashDragList from 'react-native-flashdrag-list';
import { useDrawerProgress } from '@react-navigation/drawer';
import { DrawerNavigationHelpers } from '@react-navigation/drawer/lib/typescript/src/types';
import { scheduleOnRN } from 'react-native-worklets';
import { useAnimatedReaction } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';

import RectButton from '@components/commonui/RectButton';
import { useNoxSetting } from '@stores/useApp';
import { NoxRoutes } from '@enums/Routes';
import AddPlaylistButton from '../buttons/AddPlaylistButton';
import { StorageKeys } from '@enums/Storage';
import NewPlaylistDialog from '../dialogs/NewPlaylistDialog';
import useAlert from '../dialogs/useAlert';
import ShuffleAllButton from '@components/playlists/ShuffleAllButton';
import TimerButton from '@components/playlists/TimerButton';
import PlaylistItem from '@components/playlists/PlaylistItem';
import usePlaylistBrowseTree from '@hooks/usePlaylistBrowseTree';
import useNavigation from '@hooks/useNavigation';
import { useIsLandscape } from '@hooks/useOrientation';
import { PaperText as Text } from '@components/commonui/ScaledText';
import logger from '@utils/Logger';

interface NewButtonProps {
  setNewPlaylistDialogOpen: (v: boolean) => void;
}

const SearchPlaylistAsNewButton = ({
  setNewPlaylistDialogOpen,
}: NewButtonProps) => {
  const playerStyle = useNoxSetting(state => state.playerStyle);
  return (
    <IconButton
      testID="search-playlist-as-new-playlist-button"
      icon="new-box"
      size={25}
      iconColor={playerStyle.colors.primary}
      onPress={() => setNewPlaylistDialogOpen(true)}
    />
  );
};

export const Playlists = ({
  navigation,
  drawerOpen = true,
}: {
  navigation: DrawerNavigationHelpers;
  drawerOpen?: boolean;
}) => {
  const [dialogOpen, setDialogOpen] = useState(false);
  const { t } = useTranslation();
  const noxNavigation = useNavigation(navigation);
  const isLandscape = useIsLandscape();
  const currentPlaylist = useNoxSetting(state => state.currentPlaylist);
  const currentPlayingList = useNoxSetting(state => state.currentPlayingList);
  const playlists = useNoxSetting(state => state.playlists);
  const searchPlaylist = useNoxSetting(state => state.searchPlaylist);
  const playlistIds = useNoxSetting(state => state.playlistIds);
  const playerStyle = useNoxSetting(state => state.playerStyle);
  const playerSetting = useNoxSetting(state => state.playerSetting);
  const getPlaylist = useNoxSetting(state => state.getPlaylist);
  const setCurrentPlaylist = useNoxSetting(state => state.setCurrentPlaylist);
  const setPlaylistIds = useNoxSetting(state => state.setPlaylistIds);
  const scroll = useNoxSetting(state => state.incSongListScrollCounter);
  const { removePlaylist } = usePlaylistBrowseTree();
  const { TwoWayAlert } = useAlert();

  // HACK: tried to make searchList draweritem button as addPlaylistButton, but
  // dialog disposes on textinput focus. created a dialog directly in this component
  // instead and works fine.
  const [newPlaylistDialogOpen, setNewPlaylistDialogOpen] = useState(false);

  const confirmOnDelete = (playlistId: string) => {
    const playlist = {
      title: playlists[playlistId]?.title ?? playlistId,
    };
    TwoWayAlert(
      t('PlaylistOperations.deleteListTitle', { playlist }),
      t('PlaylistOperations.deleteListMsg', { playlist }),
      () => removePlaylist(playlistId),
    );
  };

  const goToPlaylist = (playlistId: string) => {
    noxNavigation.navigate({
      route: isLandscape ? NoxRoutes.Playlist : NoxRoutes.PlayerHome,
      params: { screen: NoxRoutes.Playlist, pop: true },
    });
    if (currentPlaylist.id === playlistId) {
      scroll();
    } else {
      getPlaylist(playlistId).then(p => {
        setCurrentPlaylist(p);
        scroll();
      });
    }
  };

  const renderItem = (
    item: string,
    index: number,
    active: boolean,
    beginDrag: () => any,
  ) => {
    const playlist = playlists[item];
    return (
      <RectButton
        key={index}
        onPress={() => goToPlaylist(item)}
        onLongPress={() => {
          logger.warn('[flashdrag] begin drag via long press');
          beginDrag();
        }}
        delayLongPress={500}
        style={[
          {
            backgroundColor:
              currentPlaylist.id === item
                ? // this is a special high contrast color than primaryContainer.
                  (playerStyle.customColors.playlistDrawerBackgroundColor ??
                  playerStyle.colors.primaryContainer)
                : undefined,
          },
        ]}
      >
        <PlaylistItem
          beginDrag={() => {
            logger.warn('[flashdrag] begin drag via pressin');
            beginDrag();
          }}
          item={playlist}
          confirmOnDelete={confirmOnDelete}
          leadColor={
            currentPlayingList.id === item
              ? playerStyle.colors.primary
              : undefined
          }
        />
      </RectButton>
    );
  };

  return (
    <View style={styles.flexContainer}>
      <TouchableRipple
        style={styles.addPlaylistButtonContainer}
        onPress={() => setDialogOpen(true)}
      >
        <View style={styles.addPlaylistButtonContent}>
          <IconButton
            icon={'cards-heart'}
            onPress={() => goToPlaylist(StorageKeys.FAVORITE_PLAYLIST_KEY)}
            iconColor={playerStyle.colors.primary}
          />
          <ShuffleAllButton />
          <AddPlaylistButton open={dialogOpen} setOpen={setDialogOpen} />
          <TimerButton />
          <View style={styles.addPlaylistButtonSpacer} />
          {false && (
            <IconButton
              icon={'cog'}
              onPress={() =>
                noxNavigation.navigate({ route: NoxRoutes.Settings })
              }
            />
          )}
        </View>
      </TouchableRipple>
      <TouchableRipple
        onPress={() => goToPlaylist(StorageKeys.SEARCH_PLAYLIST_KEY)}
        style={[
          {
            backgroundColor:
              currentPlaylist.id ===
              playlists[StorageKeys.SEARCH_PLAYLIST_KEY]?.id
                ? // this is a special high contrast color than primaryContainer.
                  (playerStyle.customColors.playlistDrawerBackgroundColor ??
                  playerStyle.colors.primaryContainer)
                : undefined,
          },
        ]}
      >
        <PlaylistItem
          item={searchPlaylist}
          icon={
            <SearchPlaylistAsNewButton
              setNewPlaylistDialogOpen={setNewPlaylistDialogOpen}
            />
          }
          leadColor={
            currentPlayingList.id === searchPlaylist.id
              ? playerStyle.colors.primary
              : undefined
          }
        />
      </TouchableRipple>
      <NewPlaylistDialog
        visible={newPlaylistDialogOpen}
        fromList={searchPlaylist}
        onClose={() => setNewPlaylistDialogOpen(false)}
        onSubmit={() => setNewPlaylistDialogOpen(false)}
      />
      <FlashDragList
        showsVerticalScrollIndicator={false}
        loaded={drawerOpen}
        data={playlistIds}
        renderItem={renderItem}
        itemsSize={53}
        onSort={(fromIndex, toIndex) => {
          const copy = [...playlistIds];
          const removed = copy.splice(fromIndex, 1);
          copy.splice(toIndex, 0, removed[0]!);
          setPlaylistIds(copy);
        }}
        extraData={[
          currentPlaylist.id,
          currentPlayingList.id,
          currentPlaylist.title,
          playerStyle,
        ]}
      />
      <View style={styles.bottomInfo}>
        <Text style={styles.bottomInfoText}>
          {`${playerStyle.metaData.themeName} @ ${playerSetting.noxVersion}`}
        </Text>
      </View>
    </View>
  );
};

export default function PlaylistsWrapper({
  navigation,
}: {
  navigation: DrawerNavigationHelpers;
}) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const progress = useDrawerProgress();

  useAnimatedReaction(
    () => progress.value,
    c => {
      scheduleOnRN(setDrawerOpen, c === 1);
    },
  );

  return <Playlists navigation={navigation} drawerOpen={drawerOpen} />;
}

const styles = StyleSheet.create({
  flexContainer: {
    flex: 1,
  },
  topPadding: {
    height: 10,
  },
  addPlaylistButtonContainer: {
    height: 50,
    alignContent: 'center',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addPlaylistButtonContent: {
    flexDirection: 'row',
    alignContent: 'center',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addPlaylistButtonSpacer: {
    width: 40,
    height: 40,
  },
  bottomInfo: {
    paddingBottom: 10,
  },
  bottomInfoText: {
    textAlign: 'center',
  },
  drawerItemContainer: { flexDirection: 'row' },
  drawerItemTextContainer: { justifyContent: 'center' },
});
