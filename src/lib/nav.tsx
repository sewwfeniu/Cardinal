import { createContext, useContext } from 'react'

export interface Nav {
  openUser: (id: string) => void
  openPost: (id: number) => void
  openChat: (chatId: string) => void
}

export const NavContext = createContext<Nav>({ openUser: () => undefined, openPost: () => undefined, openChat: () => undefined })
export const useNav = () => useContext(NavContext)
