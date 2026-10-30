FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY global.json Directory.Build.props Timing.sln ./
COPY src/server/Timing.Contracts/Timing.Contracts.csproj src/server/Timing.Contracts/
COPY src/server/Timing.Server/Timing.Server.csproj src/server/Timing.Server/
RUN dotnet restore src/server/Timing.Server/Timing.Server.csproj
COPY src/server/Timing.Contracts src/server/Timing.Contracts
COPY src/server/Timing.Server src/server/Timing.Server
COPY src/client/public/data src/client/public/data
RUN dotnet publish src/server/Timing.Server/Timing.Server.csproj \
    --configuration Release --no-restore --output /app/publish

FROM mcr.microsoft.com/dotnet/aspnet:10.0-noble AS runtime
USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build --chown=1654:1654 /app/publish .
ENV ASPNETCORE_URLS=http://0.0.0.0:8080
EXPOSE 8080
USER 1654:1654
ENTRYPOINT ["dotnet", "Timing.Server.dll"]
