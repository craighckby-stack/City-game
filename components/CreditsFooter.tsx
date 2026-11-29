/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React from 'react';

export const CreditsFooter: React.FC = () => {
  return (
    <div className="hidden md:block absolute bottom-1 right-4 text-[9px] text-white/40 font-mono text-right pointer-events-auto hover:text-white/80 transition-colors">
      <a href="https://github.com/craighckby-stack/City-game" target="_blank" rel="noreferrer">
        Mutated by craighckby-stack lolz
      </a>
    </div>
  );
};
