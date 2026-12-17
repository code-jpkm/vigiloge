// Who is signed in, shared with every screen.
import { createContext, useContext } from 'react';

export const Session = createContext({
  me: null, config: {}, server: '', openAlerts: 0,
  signOut: () => {}, reload: () => {}, setOpenAlerts: () => {}, changeServer: () => {},
});
export const useSession = () => useContext(Session);
