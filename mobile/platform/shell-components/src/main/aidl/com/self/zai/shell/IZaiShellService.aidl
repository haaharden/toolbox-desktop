package com.self.zai.shell;

import android.os.ParcelFileDescriptor;

interface IZaiShellService {
    void destroy() = 16777114;
    void exit() = 1;
    int getUid() = 2;
    String exec(String command, int timeoutMs) = 3;
    byte[] screencapPng() = 4;
    String installApk(in ParcelFileDescriptor apk, long size) = 5;
}
