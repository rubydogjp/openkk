"use client";

import { createContext, useContext, type ReactNode } from "react";

export type BrandConfig = {
  marketingSiteUrl: string | null;
  productSiteUrl: string | null;
  accountIconUrl: string | null;
};

const BrandConfigContext = createContext<BrandConfig>({
  marketingSiteUrl: null,
  productSiteUrl: null,
  accountIconUrl: null,
});

export function BrandConfigProvider(props: {
  config: BrandConfig;
  children: ReactNode;
}) {
  return (
    <BrandConfigContext.Provider value={props.config}>
      {props.children}
    </BrandConfigContext.Provider>
  );
}

export function useBrandConfig(): BrandConfig {
  return useContext(BrandConfigContext);
}
