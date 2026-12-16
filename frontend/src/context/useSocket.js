import { createContext, useContext } from "react";
export const Context = createContext({});
export const useSocket = () => useContext(Context);
