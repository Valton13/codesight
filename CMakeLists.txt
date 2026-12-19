cmake_minimum_required(VERSION 3.16)

project(codesight VERSION 0.2.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)

find_package(Threads REQUIRED)

# ---------------------------------------------------------------------------
# Dependency resolution that works on BOTH kinds of distro:
#
#  - Rolling/source installs ship upstream CMake config files
#    (ProtobufConfig.cmake, gRPCConfig.cmake).
#  - Debian/Ubuntu ship only pkg-config .pc files for protobuf, so a
#    config-only lookup fails there.
#
# Strategy: try CONFIG quietly, then fall back to CMake's FindProtobuf module
# and pkg-config for gRPC. Whichever path succeeds, the rest of this file uses
# the same imported targets.
# ---------------------------------------------------------------------------
find_package(Protobuf CONFIG QUIET)
if(NOT Protobuf_FOUND)
    message(STATUS "Protobuf config not found; using CMake's FindProtobuf module")
    find_package(Protobuf MODULE REQUIRED)
endif()

if(NOT TARGET protobuf::libprotobuf)
    add_library(protobuf::libprotobuf INTERFACE IMPORTED)
    target_include_directories(protobuf::libprotobuf INTERFACE ${Protobuf_INCLUDE_DIRS})
    target_link_libraries(protobuf::libprotobuf INTERFACE ${Protobuf_LIBRARIES})
endif()

find_package(gRPC CONFIG QUIET)
if(NOT gRPC_FOUND)
    message(STATUS "gRPC config not found; using pkg-config")
    find_package(PkgConfig REQUIRED)
    pkg_check_modules(GRPCPP REQUIRED IMPORTED_TARGET grpc++)
    if(NOT TARGET gRPC::grpc++)
        add_library(gRPC::grpc++ INTERFACE IMPORTED)
        target_link_libraries(gRPC::grpc++ INTERFACE PkgConfig::GRPCPP)
    endif()
endif()

# Resolve the codegen tools explicitly rather than relying on `which` inside
# generated build rules.
find_program(PROTOC_EXECUTABLE NAMES protoc REQUIRED)
find_program(GRPC_CPP_PLUGIN NAMES grpc_cpp_plugin REQUIRED)
message(STATUS "protoc: ${PROTOC_EXECUTABLE}")
message(STATUS "grpc_cpp_plugin: ${GRPC_CPP_PLUGIN}")

enable_testing()

# ---------------------------------------------------------------------------
# tree-sitter runtime
# ---------------------------------------------------------------------------
add_library(tree-sitter STATIC
    third_party/tree-sitter/lib/src/lib.c
)
target_include_directories(tree-sitter PUBLIC
    third_party/tree-sitter/lib/include
    third_party/tree-sitter/lib/src
)

function(add_ts_grammar TARGET DIR)
    if(NOT EXISTS "${CMAKE_SOURCE_DIR}/${DIR}/parser.c")
        message(FATAL_ERROR "Grammar missing: ${DIR}. Run scripts/fetch_grammars.sh")
    endif()

    add_library(${TARGET} STATIC "${DIR}/parser.c")

    if(EXISTS "${CMAKE_SOURCE_DIR}/${DIR}/scanner.c")
        target_sources(${TARGET} PRIVATE "${DIR}/scanner.c")
    elseif(EXISTS "${CMAKE_SOURCE_DIR}/${DIR}/scanner.cc")
        target_sources(${TARGET} PRIVATE "${DIR}/scanner.cc")
    endif()

    target_include_directories(${TARGET} PUBLIC "${DIR}")
    target_link_libraries(${TARGET} PUBLIC tree-sitter)
endfunction()

add_ts_grammar(ts-python      third_party/tree-sitter-python/src)
add_ts_grammar(ts-javascript  third_party/tree-sitter-javascript/src)
add_ts_grammar(ts-typescript  third_party/tree-sitter-typescript/typescript/src)
add_ts_grammar(ts-tsx         third_party/tree-sitter-typescript/tsx/src)
add_ts_grammar(ts-c           third_party/tree-sitter-c/src)
add_ts_grammar(ts-cpp         third_party/tree-sitter-cpp/src)
add_ts_grammar(ts-go          third_party/tree-sitter-go/src)
add_ts_grammar(ts-java        third_party/tree-sitter-java/src)
add_ts_grammar(ts-csharp      third_party/tree-sitter-c-sharp/src)
add_ts_grammar(ts-rust        third_party/tree-sitter-rust/src)
add_ts_grammar(ts-ruby        third_party/tree-sitter-ruby/src)
add_ts_grammar(ts-php         third_party/tree-sitter-php/php/src)

set(TS_GRAMMARS
    ts-python ts-javascript ts-typescript ts-tsx
    ts-c ts-cpp ts-go ts-java ts-csharp ts-rust ts-ruby ts-php
)

# ---------------------------------------------------------------------------
# Protobuf / gRPC codegen
# ---------------------------------------------------------------------------
set(PROTO_FILE "${CMAKE_SOURCE_DIR}/python/proto/codesight.proto")
set(PROTO_SRC "${CMAKE_BINARY_DIR}/codesight.pb.cc")
set(PROTO_HDR "${CMAKE_BINARY_DIR}/codesight.pb.h")
set(GRPC_SRC "${CMAKE_BINARY_DIR}/codesight.grpc.pb.cc")
set(GRPC_HDR "${CMAKE_BINARY_DIR}/codesight.grpc.pb.h")

add_custom_command(
    OUTPUT ${PROTO_SRC} ${PROTO_HDR} ${GRPC_SRC} ${GRPC_HDR}
    COMMAND ${PROTOC_EXECUTABLE}
            --grpc_out=${CMAKE_BINARY_DIR}
            --cpp_out=${CMAKE_BINARY_DIR}
            -I${CMAKE_SOURCE_DIR}/python/proto
            --plugin=protoc-gen-grpc=${GRPC_CPP_PLUGIN}
            ${PROTO_FILE}
    DEPENDS ${PROTO_FILE}
    COMMENT "Generating protobuf and gRPC code"
    VERBATIM
)

# ---------------------------------------------------------------------------
# Main executable
# ---------------------------------------------------------------------------
set(SOURCES
    src/main.cpp
    src/utils/file_filter.cpp
    src/parser/parser.cpp
    src/ipc/grpc_client.cpp
    ${PROTO_SRC}
    ${GRPC_SRC}
)

if(UNIX AND NOT APPLE)
    list(APPEND SOURCES src/watcher/watcher_linux.cpp)
else()
    message(FATAL_ERROR "Only Linux is supported in this version.")
endif()

add_executable(codesight ${SOURCES})

target_include_directories(codesight PRIVATE
    ${CMAKE_SOURCE_DIR}/src
    ${CMAKE_BINARY_DIR}
)

target_link_libraries(codesight PRIVATE
    Threads::Threads
    ${TS_GRAMMARS}
    gRPC::grpc++
    protobuf::libprotobuf
)

target_compile_options(codesight PRIVATE
    $<$<CXX_COMPILER_ID:GNU>:-Wall -Wextra>
)

# ---------------------------------------------------------------------------
# Unit tests: parser + file filter only, no gRPC dependency
# ---------------------------------------------------------------------------
add_executable(codesight_tests
    tests/cpp/test_parser.cpp
    src/parser/parser.cpp
    src/utils/file_filter.cpp
)

target_include_directories(codesight_tests PRIVATE
    ${CMAKE_SOURCE_DIR}/src
)

target_link_libraries(codesight_tests PRIVATE
    Threads::Threads
    ${TS_GRAMMARS}
)

target_compile_options(codesight_tests PRIVATE
    $<$<CXX_COMPILER_ID:GNU>:-Wall -Wextra>
)

add_test(NAME codesight_tests COMMAND codesight_tests)