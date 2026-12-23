#
# Copyright 2024 The Android Open Source Project
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#      http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.
#
# Vendored from androidx/media libraries/decoder_mpegh (tag 1.6.1) with one
# local change, marked below: libmpegh's FetchContent dependencies (ilo,
# mmtisobmff) resolve to the vendored copies in this directory instead of
# cloning from GitHub at configure time (mmtisobmff's upstream declaration
# even uses an SSH URL, which CI cannot clone). See ../../NOTICE.md.

cmake_minimum_required(VERSION 3.21.0 FATAL_ERROR)

# Enable C++11 features.
set(CMAKE_CXX_STANDARD 11)

# Define project name for your JNI module
project(libmpeghJNI C CXX)

if(${ANDROID_ABI} MATCHES "armeabi-v7a")
  add_compile_options("-mfpu=neon")
  add_compile_options("-marm")
  add_compile_options("-fPIC")
endif()

set(libmpegh_jni_root "${CMAKE_CURRENT_SOURCE_DIR}")

# Local change: vendored FetchContent sources (no network at build time).
set(FETCHCONTENT_SOURCE_DIR_ILO "${libmpegh_jni_root}/ilo"
    CACHE PATH "Vendored ilo sources" FORCE)
set(FETCHCONTENT_SOURCE_DIR_MMTISOBMFF "${libmpegh_jni_root}/mmtisobmff"
    CACHE PATH "Vendored mmtisobmff sources" FORCE)

# Build libmpegh.
add_subdirectory("${libmpegh_jni_root}/libmpegh"
                 EXCLUDE_FROM_ALL)

# Add the include directory from libmpegh.
include_directories ("${libmpegh_jni_root}/libmpegh/include")

# Build libmpeghJNI.
add_library(mpeghJNI
            SHARED
            mpegh_jni.cpp)

# Locate NDK log library.
find_library(android_log_lib log)

# Link libmpeghJNI against used libraries.
target_link_libraries(mpeghJNI
                      PRIVATE android
                      PRIVATE mpeghdec
                      PRIVATE ${android_log_lib})

# Enable 16 KB ELF alignment.
target_link_options(mpeghJNI
                    PRIVATE "-Wl,-z,max-page-size=16384")
